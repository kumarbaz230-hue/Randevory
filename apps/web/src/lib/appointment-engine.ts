import { Appointment, Business, Service, Staff, TimeSlot, WorkingHour } from '@/types';

/**
 * RANDEVORY Slot Hesaplama ve Çakışma Önleme Motoru
 * Bu motor hem istemci hem de sunucu tarafında aynı mantıkla çalışarak
 * çakışan randevuların oluşmasını 0'a indirir.
 */

// Saat string'ini (HH:mm veya HH:mm:ss) dakikaya çevirir (Örn: "09:30" -> 570)
export function timeToMinutes(timeStr: string): number {
  const [hours, minutes] = (timeStr || '00:00').split(':').map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

// Kapanış saatini dakikaya çevirir: "00:00" (gece yarısı) veya açılıştan küçük saatleri (gece 01:00, 02:00 vb.)
// gün sonu / gece mesaisi olarak doğru hesaplar (Örn: open 09:00, close 00:00 -> 1440 dk = 24:00)
export function closeTimeToMinutes(closeTimeStr: string, openMinutes: number): number {
  const rawClose = timeToMinutes(closeTimeStr);
  if (rawClose === 0) {
    return 24 * 60; // 00:00 gece yarısı = 1440 dakika
  }
  if (rawClose <= openMinutes) {
    return rawClose + 24 * 60; // Örn: 09:00 - 02:00 gece mesaisi
  }
  return rawClose;
}

// Dakikayı saat string'ine (HH:mm) çevirir (Örn: 570 -> "09:30", 1440 -> "00:00")
export function minutesToTime(minutes: number): string {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const mins = normalized % 60;
  return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;
}

/**
 * İki zaman aralığının çakışıp çakışmadığını kontrol eder.
 * [startA, endA) ve [startB, endB)
 */
export function isOverlapping(
  startA: Date,
  endA: Date,
  startB: Date,
  endB: Date
): boolean {
  return startA < endB && endA > startB;
}

/**
 * Belirli bir tarih, hizmet ve personel için uygun randevu saatlerini hesaplar.
 */
export function generateAvailableSlots(params: {
  date: Date; // Hedef gün
  service: Service;
  staffList: Staff[]; // İlgili veya tüm personeller
  workingHours: WorkingHour[]; // İşletme çalışma saatleri
  existingAppointments: Appointment[];
  slotIntervalMinutes?: number;
  includeBooked?: boolean; // Dolu saatleri de (available: false) döndür
}): TimeSlot[] {
  const {
    date,
    service,
    staffList,
    workingHours,
    existingAppointments,
    slotIntervalMinutes = 30,
    includeBooked = false,
  } = params;

  const dayOfWeek = date.getDay(); // 0: Pazar, 1: Pazartesi...
  const daySchedule = workingHours.find((w) => w.day_of_week === dayOfWeek);

  // İşletme bu gün kapalıysa boş liste döndür
  if (!daySchedule || !daySchedule.is_open) {
    return [];
  }

  const openMinutes = timeToMinutes(daySchedule.open_time);
  const closeMinutes = closeTimeToMinutes(daySchedule.close_time, openMinutes);
  const serviceDuration = service.duration_minutes + (service.buffer_after_minutes || 0);

  const availableSlots: TimeSlot[] = [];
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();

  // Hedef günün başlangıç ve bitişi
  const now = new Date();

  // openMinutes'tan closeMinutes'a kadar slot adımlarıyla ilerle
  for (let m = openMinutes; m + serviceDuration <= closeMinutes; m += slotIntervalMinutes) {
    // Öğle molası kontrolü
    if (daySchedule.break_start && daySchedule.break_end) {
      const breakStart = timeToMinutes(daySchedule.break_start);
      const breakEnd = timeToMinutes(daySchedule.break_end);
      if (m < breakEnd && m + serviceDuration > breakStart) {
        continue; // Mola aralığına denk geliyor
      }
    }

    const slotStart = new Date(year, month, day, Math.floor(m / 60), m % 60, 0);
    const slotEnd = new Date(slotStart.getTime() + service.duration_minutes * 60 * 1000);

    // Geçmiş zaman kontrolü (Bugün ise şu anki saatten önce olamaz)
    if (slotStart <= now) {
      continue;
    }

    // Bu hizmeti verebilen personelleri filtrele
    const eligibleStaff = staffList.filter(
      (staff) =>
        staff.assigned_service_ids.length === 0 ||
        staff.assigned_service_ids.includes(service.id)
    );

    if (eligibleStaff.length === 0) {
      continue;
    }

    // Bu slot için uygun en az bir personel bul
    let freeStaff: Staff | null = null;
    for (const staff of eligibleStaff) {
      const hasConflict = existingAppointments.some((appt) => {
        if (appt.staff_id !== staff.id) return false;
        if (appt.status === 'cancelled' || appt.status === 'no_show') return false;

        const apptStart = new Date(appt.start_time);
        const apptEnd = new Date(appt.end_time);

        return isOverlapping(slotStart, slotEnd, apptStart, apptEnd);
      });

      if (!hasConflict) {
        freeStaff = staff;
        break;
      }
    }

    if (freeStaff) {
      availableSlots.push({
        time: minutesToTime(m),
        isoStartTime: slotStart.toISOString(),
        isoEndTime: slotEnd.toISOString(),
        available: true,
        staff_id: freeStaff.id,
        staff_name: freeStaff.name,
      });
    } else if (includeBooked) {
      availableSlots.push({
        time: minutesToTime(m),
        isoStartTime: slotStart.toISOString(),
        isoEndTime: slotEnd.toISOString(),
        available: false,
        staff_id: eligibleStaff[0].id,
        staff_name: eligibleStaff[0].name,
      });
    }
  }

  return availableSlots;
}

/**
 * Randevu kaydetmeden önce son çakışma güvencesi doğrulaması
 */
export function validateAppointmentConflict(params: {
  staffId: string;
  startTime: string;
  endTime: string;
  existingAppointments: Appointment[];
  excludeAppointmentId?: string;
}): { valid: boolean; reason?: string } {
  const { staffId, startTime, endTime, existingAppointments, excludeAppointmentId } = params;

  const reqStart = new Date(startTime);
  const reqEnd = new Date(endTime);

  if (reqStart >= reqEnd) {
    return { valid: false, reason: 'Bitiş zamanı başlangıç zamanından sonra olmalıdır.' };
  }

  const conflict = existingAppointments.find((appt) => {
    if (excludeAppointmentId && appt.id === excludeAppointmentId) return false;
    if (appt.staff_id !== staffId) return false;
    if (appt.status === 'cancelled' || appt.status === 'no_show') return false;

    const aStart = new Date(appt.start_time);
    const aEnd = new Date(appt.end_time);

    return isOverlapping(reqStart, reqEnd, aStart, aEnd);
  });

  if (conflict) {
    return {
      valid: false,
      reason: 'Seçilen personel için bu saat aralığında başka bir randevu zaten mevcut.',
    };
  }

  return { valid: true };
}
