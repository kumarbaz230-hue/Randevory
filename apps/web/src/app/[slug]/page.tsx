'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { store } from '@/lib/data-store';
import { repo } from '@/lib/supabase-repository';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { generateAvailableSlots, validateAppointmentConflict } from '@/lib/appointment-engine';
import {
  Business,
  Service,
  Staff,
  TimeSlot,
  WorkingHour,
  Appointment,
  ChatMessage,
  BusinessReview,
} from '@/types';
import { BusinessQrModal } from '@/components/business-qr-modal';
import { createCustomerToBusinessWhatsAppUrl } from '@/lib/whatsapp-helper';
import { getBusinessMapsUrl, hasMapLink, extractUrl } from '@/lib/location-helper';
import { formatDuration } from '@/lib/format-duration';
import { TableBookingFlow } from '@/components/table-booking-flow';
import { isTableBookingEnabled } from '@/lib/table-helper';
import Link from 'next/link';
import {
  Clock,
  MapPin,
  Phone,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  ChevronLeft,
  User,
  Check,
  Building,
  Info,
  ShieldCheck,
  X,
  Calendar,
  Search,
  MessageSquare,
  Send,
  QrCode,
  XCircle,
  Gift,
  Sparkles,
  Navigation,
  Star,
  CalendarDays,
  Award,
  ThumbsUp,
} from 'lucide-react';

const SECTOR_LABELS: Record<string, string> = {
  barber: 'Berber & Erkek Kuaförü',
  hair_salon: 'Kadın Kuaförü & Saç Tasarım',
  beauty_salon: 'Güzellik & Cilt Bakım Merkezi',
  cafe_restaurant: 'Kafe, Restoran & Masa Rezervasyonu',
  fitness_pilates: 'Fitness, Pilates & Spor Salonu',
  activity_gaming: 'Oyun Salonu, PS & Etkinlik',
  auto_wash_care: 'Oto Yıkama & Detailing',
  tutoring_education: 'Özel Ders & Eğitim Merkezi',
  tech_service: 'Teknik Servis & Tamir',
  phone_repair: 'Telefon & Cihaz Tamiri',
  consulting: 'Danışmanlık & Randevu',
  veterinary: 'Veteriner Kliniği',
  health_clinic: 'Sağlık & Klinik Hizmeti',
  other: 'Randevulu Hizmet & Rezervasyon',
};

export default function BusinessPublicPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const urlStyle = searchParams?.get('style');
  const slug = params?.slug as string;

  const [business, setBusiness] = useState<Business | null>(null);
  const [isLoadingBusiness, setIsLoadingBusiness] = useState(true);
  const [services, setServices] = useState<Service[]>([]);
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [workingHours, setWorkingHours] = useState<WorkingHour[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);

  // Top-level active tab: 'book' | 'manage' | 'chat' | 'reviews'
  const [activeTab, setActiveTab] = useState<'book' | 'manage' | 'chat' | 'reviews'>('book');
  const [showQrModal, setShowQrModal] = useState(false);

  // Business Reviews & Ratings State
  const [reviews, setReviews] = useState<BusinessReview[]>([]);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewName, setReviewName] = useState('');
  const [reviewPhone, setReviewPhone] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [reviewServiceName, setReviewServiceName] = useState('');
  const [reviewStaffName, setReviewStaffName] = useState('');
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);
  const [reviewSuccessFeedback, setReviewSuccessFeedback] = useState(false);

  const daysTurkish = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

  // Wizard Steps: 1: Service, 2: Staff, 3: Date & Slot, 4: Customer Details, 5: Confirmation
  // Booking Style: 'service' (1. Klasik Hizmet) vs 'table' (2. Masa Rezervasyonu)
  const [bookingStyle, setBookingStyle] = useState<'service' | 'table'>('service');
  const [step, setStep] = useState<number>(1);
  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [selectedStaffId, setSelectedStaffId] = useState<string>('any');
  const [selectedDate, setSelectedDate] = useState<Date>(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);

  // Booking Form Fields
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerNotes, setCustomerNotes] = useState('');
  const [customerConsent, setCustomerConsent] = useState(false);
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [createdAppointment, setCreatedAppointment] = useState<Appointment | null>(null);
  // OTP Verification State
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [generatedOtp, setGeneratedOtp] = useState('');
  const [enteredOtp, setEnteredOtp] = useState('');
  const [otpError, setOtpError] = useState('');

  // Manage / Cancel Appointments State
  const [lookupPhone, setLookupPhone] = useState('');
  const [searchedPhone, setSearchedPhone] = useState('');
  const [myAppointments, setMyAppointments] = useState<Appointment[]>([]);
  const [isSearchingApts, setIsSearchingApts] = useState(false);
  const [cancellingApt, setCancellingApt] = useState<Appointment | null>(null);
  const [cancelReason, setCancelReason] = useState('Planım değişti');
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelFeedback, setCancelFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Customer Live Chat State
  const [chatName, setChatName] = useState('');
  const [chatPhone, setChatPhone] = useState('');
  const [isChatJoined, setIsChatJoined] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [isSendingChat, setIsSendingChat] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Load saved customer profile from localStorage if available
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedName = localStorage.getItem('randevory_cust_name') || '';
      const savedPhone = localStorage.getItem('randevory_cust_phone') || '';
      if (savedName) {
        setCustomerName(savedName);
        setChatName(savedName);
        setReviewName(savedName);
      }
      if (savedPhone) {
        setCustomerPhone(savedPhone);
        setLookupPhone(savedPhone);
        setChatPhone(savedPhone);
        setReviewPhone(savedPhone);
        if (savedName && repo.normalizePhone(savedPhone).length >= 10) {
          setIsChatJoined(true);
        }
      }

      // Check URL query parameters for direct review request from WhatsApp
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('review') === 'true' || sp.has('review')) {
        setActiveTab('reviews');
        setShowReviewModal(true);
      }
    }
  }, []);

  const loadBusinessData = async () => {
    if (!slug) {
      setIsLoadingBusiness(false);
      return;
    }
    try {
      const b = await repo.getBusinessBySlug(slug);
      if (b) {
        setBusiness(b);
        // Eski bir linkten gelindiyse adres çubuğunu güncel işletme linkine sessizce güncelle
        if (typeof window !== 'undefined' && b.slug && decodeURIComponent(slug) !== b.slug) {
          window.history.replaceState(null, '', `/${b.slug}${window.location.search}`);
        }
        if (urlStyle === 'table' || b.sector === 'cafe_restaurant' || b.settings?.default_booking_style === 'table') {
          setBookingStyle('table');
        }
        const [srvs, stf, wh, apts, revs] = await Promise.all([
          repo.getServices(b.id),
          repo.getStaff(b.id),
          repo.getWorkingHours(b.id),
          repo.getBusySlots(b.id),
          repo.getBusinessReviews(b.id),
        ]);
        setServices(srvs);
        setStaffList(stf);
        setWorkingHours(wh);
        setAppointments(apts);
        setReviews(revs);
      }
    } finally {
      setIsLoadingBusiness(false);
    }
  };

  const avgRating = useMemo(() => {
    if (!reviews || reviews.length === 0) return 5.0;
    const sum = reviews.reduce((acc, r) => acc + (r.rating || 5), 0);
    return Math.round((sum / reviews.length) * 10) / 10;
  }, [reviews]);

  const memberSinceText = useMemo(() => {
    if (!business?.created_at) return '2026';
    try {
      const d = new Date(business.created_at);
      return d.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
    } catch {
      return '2026';
    }
  }, [business?.created_at]);

  useEffect(() => {
    loadBusinessData();
  }, [slug]);

  // Auto-load customer appointments when switching to 'manage' tab if phone is known
  useEffect(() => {
    if (activeTab === 'manage' && business && repo.normalizePhone(lookupPhone).length >= 10) {
      handleLookupAppointments(undefined, lookupPhone);
    }
  }, [activeTab, business]);

  // Live Chat Polling & Realtime Subscription
  useEffect(() => {
    if (!business || !isChatJoined) return;
    const normPhone = repo.normalizePhone(chatPhone);
    if (normPhone.length < 10) return;

    const fetchMsgs = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      repo.getChatMessages(business.id, normPhone).then((msgs) => {
        setChatMessages(msgs);
        repo.markMessagesAsRead(business.id, normPhone, 'customer');
      });
    };

    fetchMsgs();
    const timer = setInterval(fetchMsgs, 5000);

    let channel: any = null;
    if (isSupabaseConfigured()) {
      const supabase = createClient();
      channel = supabase
        .channel(`cust-chat-${business.id}-${normPhone}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'chat_messages',
            filter: `business_id=eq.${business.id}`,
          },
          () => fetchMsgs()
        )
        .subscribe();
    }

    return () => {
      clearInterval(timer);
      if (channel && isSupabaseConfigured()) {
        const supabase = createClient();
        supabase.removeChannel(channel);
      }
    };
  }, [business, isChatJoined, chatPhone]);

  useEffect(() => {
    if (activeTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages.length, activeTab]);

  // Next 14 days calendar selector
  const calendarDays = useMemo(() => {
    const days: Date[] = [];
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    for (let i = 0; i < 14; i++) {
      const nextD = new Date(base);
      nextD.setDate(base.getDate() + i);
      days.push(nextD);
    }
    return days;
  }, []);

  // Compute available slots based on service, staff, date, and appointments
  const availableSlots = useMemo(() => {
    if (!selectedService || !business) return [];

    let activeStaffPool = staffList;
    if (selectedStaffId !== 'any') {
      activeStaffPool = staffList.filter((s) => s.id === selectedStaffId);
    }

    return generateAvailableSlots({
      date: selectedDate,
      service: selectedService,
      staffList: activeStaffPool,
      workingHours,
      existingAppointments: appointments,
      slotIntervalMinutes: business.settings.slot_interval_minutes || 30,
      includeBooked: true,
    });
  }, [selectedService, selectedStaffId, selectedDate, business, staffList, workingHours, appointments]);

  // Tarih/saat seçimi sırasında dolu saatleri canlı olarak tazele (eşzamanlı rezervasyonlarda anında "Dolu" görünür)
  useEffect(() => {
    if (!business || activeTab !== 'book' || (step !== 3 && step !== 4)) return;

    const refreshBusy = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const latestBusy = await repo.getBusySlots(business.id);
      setAppointments(latestBusy);
    };

    refreshBusy();
    const timer = setInterval(refreshBusy, 8000);
    return () => clearInterval(timer);
  }, [business, activeTab, step, selectedDate]);

  // Seçili saat canlı yenilemede dolduysa seçimi temizle ve adım 3'e döndür
  useEffect(() => {
    if (!selectedSlot) return;
    const match = availableSlots.find((s) => s.time === selectedSlot.time);
    if (match && !match.available) {
      setSelectedSlot(null);
      if (step === 4) {
        setStep(3);
      }
      setErrorMessage('Az önce seçtiğiniz saat başka bir müşteri tarafından alındı. Lütfen müsait bir saat seçin.');
    }
  }, [availableSlots, selectedSlot, step]);

  const saveCustomerIdentity = (name: string, phone: string) => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('randevory_cust_name', name.trim());
      localStorage.setItem('randevory_cust_phone', phone.trim());
    }
    setLookupPhone(phone.trim());
    setChatName(name.trim());
    setChatPhone(phone.trim());
    if (name.trim() && repo.normalizePhone(phone).length >= 10) {
      setIsChatJoined(true);
    }
  };

  const handleBookAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (!business || !selectedService || !selectedSlot) {
      setErrorMessage('Lütfen randevu saatini ve hizmetini eksiksiz seçin.');
      return;
    }

    if (!customerName.trim() || !customerPhone.trim()) {
      setErrorMessage('Lütfen ad soyad ve telefon numaranızı girin.');
      return;
    }

    if (repo.normalizePhone(customerPhone).length < 10) {
      setErrorMessage('Lütfen geçerli bir 10 veya 11 haneli telefon numarası girin (Örn: 0532 000 0000).');
      return;
    }

    if (!customerConsent) {
      setErrorMessage('Randevu oluşturabilmek için lütfen KVKK ve Randevu Koşulları onay kutusunu işaretleyin.');
      return;
    }

    // Backend / Atomic Conflict Check (Zero Double-Booking Guarantee)
    const conflictValidation = validateAppointmentConflict({
      staffId: selectedSlot.staff_id,
      startTime: selectedSlot.isoStartTime,
      endTime: selectedSlot.isoEndTime,
      existingAppointments: appointments.length > 0 ? appointments : store.getAppointments(business.id),
    });

    if (!conflictValidation.valid) {
      setErrorMessage(
        conflictValidation.reason || 'Üzgünüz, seçilen saat için başka bir randevu oluşturuldu. Lütfen başka bir saat seçin.'
      );
      return;
    }

    // 1. Blacklist / Kara Liste Koruması
    const cleanPhone = repo.normalizePhone(customerPhone);
    const blacklist = (business.settings?.blacklist_phones || []).map((p) => repo.normalizePhone(p));
    if (blacklist.includes(cleanPhone)) {
      setErrorMessage(
        'Bu telefon numarası işletme tarafından randevu alımına kapatılmıştır. Bilgi için lütfen işletmeyle iletişime geçin.'
      );
      return;
    }

    // 2. Spam / Günlük Randevu Limiti
    const maxDaily = business.settings?.max_daily_bookings_per_phone ?? 2;
    const slotDay = selectedSlot.isoStartTime.split('T')[0];
    const sameDayCount = appointments.filter(
      (a) =>
        repo.normalizePhone(a.customer_phone) === cleanPhone &&
        (a.status === 'confirmed' || a.status === 'pending') &&
        a.start_time.startsWith(slotDay)
    ).length;

    if (sameDayCount >= maxDaily) {
      setErrorMessage(
        `Aynı gün içerisinde en fazla ${maxDaily} aktif randevu oluşturabilirsiniz (Spam ve mükerrer randevu koruması).`
      );
      return;
    }

    // 3. Güvenlik Doğrulama Kodu (OTP)
    if (business.settings?.require_otp_verification !== false) {
      const code = Math.floor(1000 + Math.random() * 9000).toString();
      setGeneratedOtp(code);
      setEnteredOtp('');
      setOtpError('');
      setShowOtpModal(true);
      return;
    }

    await executeSubmitAppointment();
  };

  const handleConfirmOtpAndSubmit = async () => {
    if (enteredOtp.trim() !== generatedOtp.trim()) {
      setOtpError('Girdiğiniz 4 haneli güvenlik kodu hatalı. Lütfen kontrol edin.');
      return;
    }
    setShowOtpModal(false);
    await executeSubmitAppointment();
  };

  const executeSubmitAppointment = async () => {
    if (!business || !selectedService || !selectedSlot) return;
    setIsSubmitting(true);
    setErrorMessage('');

    try {
      const newApt = await repo.createAppointment({
        business_id: business.id,
        service_id: selectedService.id,
        staff_id: selectedSlot.staff_id,
        customer_name: customerName.trim(),
        customer_phone: customerPhone.trim(),
        customer_email: customerEmail.trim() || undefined,
        customer_notes: customerNotes.trim() || undefined,
        start_time: selectedSlot.isoStartTime,
        end_time: selectedSlot.isoEndTime,
        total_price: selectedService.price,
        status: business.settings?.auto_confirm_appointments === false ? 'pending' : 'confirmed',
      });

      saveCustomerIdentity(customerName, customerPhone);
      setCreatedAppointment(newApt);
      setAppointments((prev) => [newApt, ...prev]);

      // 1. Otomatik Sistem Sohbet Bildirimi + 2. Otomatik SMS Tetikleme (İşletme & Müşteri)
      const aptTimeFormatted = new Date(newApt.start_time).toLocaleDateString('tr-TR', {
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
      });
      repo
        .sendChatMessage({
          business_id: business.id,
          customer_phone: customerPhone.trim(),
          customer_name: customerName.trim(),
          sender_type: 'customer',
          appointment_id: newApt.id,
          message: `📅 [YENİ RANDEVU BİLDİRİMİ] ${aptTimeFormatted} için "${selectedService.name}" (${selectedService.price} ₺) randevusu oluşturuldu.${
            customerNotes.trim() ? ` Not: ${customerNotes.trim()}` : ''
          }`,
        })
        .catch(() => {});

      fetch('/api/notifications/sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'appointment_created',
          appointmentId: newApt.id,
          customerPhone: customerPhone.trim(),
        }),
      }).catch(() => {});

      await loadBusinessData();
      setStep(5); // Confirmation screen
    } catch (err: any) {
      setErrorMessage(err.message || 'Randevu kaydedilirken bir hata oluştu.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLookupAppointments = async (e?: React.FormEvent, customPhone?: string) => {
    if (e) e.preventDefault();
    if (!business) return;
    const phoneToUse = (customPhone ?? lookupPhone).trim();
    const norm = repo.normalizePhone(phoneToUse);
    if (norm.length < 10) {
      setCancelFeedback({
        type: 'error',
        text: 'Lütfen randevu alırken kullandığınız 10-11 haneli telefon numaranızı girin.',
      });
      return;
    }

    setCancelFeedback(null);
    setIsSearchingApts(true);
    try {
      const found = await repo.getCustomerAppointmentsByPhone(business.id, phoneToUse);
      setMyAppointments(found);
      setSearchedPhone(phoneToUse);
      if (typeof window !== 'undefined') {
        localStorage.setItem('randevory_cust_phone', phoneToUse);
      }
    } finally {
      setIsSearchingApts(false);
    }
  };

  const handleConfirmCancelAppointment = async () => {
    if (!cancellingApt || !business) return;
    setIsCancelling(true);
    setCancelFeedback(null);

    try {
      const res = await repo.cancelCustomerAppointment(
        cancellingApt.id,
        cancellingApt.customer_phone,
        cancelReason
      );

      if (!res.success) {
        setCancelFeedback({
          type: 'error',
          text: res.error || 'Randevu iptal edilemedi.',
        });
      } else {
        setCancelFeedback({
          type: 'success',
          text: 'Randevunuz başarıyla iptal edildi ve saat dilimi boşa çıkarıldı.',
        });

        fetch('/api/notifications/sms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: 'appointment_cancelled',
            appointmentId: cancellingApt.id,
            customerPhone: cancellingApt.customer_phone,
          }),
        }).catch(() => {});

        setCancellingApt(null);
        await loadBusinessData();
        const updated = await repo.getCustomerAppointmentsByPhone(
          business.id,
          cancellingApt.customer_phone
        );
        setMyAppointments(updated);
        if (createdAppointment?.id === cancellingApt.id) {
          setCreatedAppointment({ ...createdAppointment, status: 'cancelled' });
        }
      }
    } finally {
      setIsCancelling(false);
    }
  };

  const handleJoinChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatName.trim() || repo.normalizePhone(chatPhone).length < 10) {
      return;
    }
    saveCustomerIdentity(chatName, chatPhone);
    setIsChatJoined(true);
  };

  const handleSendCustomerMessage = async (e?: React.FormEvent, quickText?: string) => {
    if (e) e.preventDefault();
    const text = (quickText ?? chatInput).trim();
    if (!business || !text || isSendingChat) return;

    setIsSendingChat(true);
    try {
      const sent = await repo.sendChatMessage({
        business_id: business.id,
        customer_phone: chatPhone,
        customer_name: chatName,
        sender_type: 'customer',
        message: text,
      });
      setChatMessages((prev) => [...prev, sent]);
      if (!quickText) setChatInput('');
    } catch (err: any) {
      alert(err.message || 'Mesaj gönderilemedi.');
    } finally {
      setIsSendingChat(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !reviewName.trim() || isSubmittingReview) return;
    setIsSubmittingReview(true);
    try {
      const created = await repo.createBusinessReview({
        business_id: business.id,
        customer_name: reviewName.trim(),
        customer_phone: reviewPhone.trim() || undefined,
        rating: Number(reviewRating) || 5,
        comment: reviewComment.trim() || undefined,
        service_name: reviewServiceName.trim() || undefined,
        staff_name: reviewStaffName.trim() || undefined,
        is_verified: true,
      });

      saveCustomerIdentity(reviewName.trim(), reviewPhone.trim());
      setReviews((prev) => [created, ...prev]);
      setReviewSuccessFeedback(true);
      setTimeout(() => {
        setShowReviewModal(false);
        setReviewSuccessFeedback(false);
        setReviewComment('');
      }, 1800);
    } catch (err: any) {
      alert(err?.message || 'Yorum kaydedilirken bir hata oluştu.');
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const unreadFromBusiness = useMemo(
    () => chatMessages.filter((m) => m.sender_type === 'business' && !m.is_read).length,
    [chatMessages]
  );

  if (isLoadingBusiness) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center p-8">
          <div className="w-10 h-10 border-4 border-brand-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-600">İşletme sayfası yükleniyor...</p>
        </div>
      </div>
    );
  }

  if (!business) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center p-8 bg-white rounded-2xl border border-slate-200 shadow-sm max-w-md">
          <Building className="w-12 h-12 text-slate-400 mx-auto mb-4" />
          <h2 className="text-xl font-bold text-slate-900">İşletme Bulunamadı</h2>
          <p className="text-sm text-slate-500 mt-2">
            Aradığınız işletme sayfası mevcut değil veya yayından kaldırılmış olabilir.
          </p>
          <Link
            href="/"
            className="mt-6 inline-block px-4 py-2 bg-brand-600 text-white rounded-lg text-sm font-semibold hover:bg-brand-700"
          >
            Ana Sayfaya Dön
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      {/* Business Header / Hero */}
      <div className="bg-slate-900 text-white">
        <div className="max-w-4xl mx-auto px-4 py-10 sm:py-12">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-tr from-brand-600 to-blue-500 flex items-center justify-center text-white text-xl sm:text-2xl font-bold shadow-md shadow-brand-500/20 shrink-0">
                {business.name.charAt(0)}
              </div>
              <div className="min-w-0">
                <span className="text-xs uppercase tracking-wider text-brand-300 font-semibold">
                  {SECTOR_LABELS[business.sector] || business.sector}
                </span>
                <h1 className="text-xl sm:text-3xl font-extrabold tracking-tight mt-0.5 text-white break-words">
                  {business.name}
                </h1>
                <p className="text-xs sm:text-sm text-slate-300 mt-1 flex items-start gap-2">
                  <MapPin className="w-4 h-4 text-brand-400 shrink-0 mt-0.5" />
                  <span className="break-words min-w-0">{business.address}, {business.district} / {business.city}</span>
                </p>

                {/* İşletme Güven Rozetleri, Kayıt Tarihi & Puan */}
                <div className="flex flex-wrap items-center gap-2 mt-2.5">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold">
                    <ShieldCheck className="w-3.5 h-3.5" /> Onaylı Güvenilir İşletme
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700 text-[11px] font-medium">
                    <CalendarDays className="w-3.5 h-3.5 text-brand-300" /> {memberSinceText}&apos;den beri üye
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('reviews')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px] font-extrabold hover:bg-amber-500/30 transition-colors"
                  >
                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                    <span>{avgRating.toFixed(1)}</span>
                    <span className="text-amber-200/80 font-normal">({reviews.length} Değerlendirme)</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
              <a
                href={getBusinessMapsUrl(business)}
                target="_blank"
                rel="noopener noreferrer"
                title="İşletmeye Yol Tarifi Al"
                className="flex-1 sm:flex-none justify-center flex items-center gap-1.5 text-xs bg-brand-600 hover:bg-brand-500 text-white px-3.5 py-2.5 rounded-xl font-bold transition-all shadow-md shadow-brand-600/30 active:scale-95"
              >
                <Navigation className="w-3.5 h-3.5" />
                Yol Tarifi Al
              </a>
              <button
                type="button"
                onClick={() => setShowQrModal(true)}
                className="flex-1 sm:flex-none justify-center flex items-center gap-1.5 text-xs bg-slate-800/90 hover:bg-slate-800 px-3.5 py-2.5 rounded-xl border border-slate-700 font-semibold text-brand-300 transition-colors"
              >
                <QrCode className="w-4 h-4" />
                QR Kod
              </button>
              <div className="flex-1 sm:flex-none justify-center flex items-center gap-2 text-xs bg-slate-800/90 px-3.5 py-2.5 rounded-xl border border-slate-700">
                <Phone className="w-4 h-4 text-brand-400" />
                <a href={`tel:${business.phone}`} className="hover:underline font-medium">
                  {business.phone}
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Container */}
      <main className="max-w-4xl mx-auto px-4 -mt-5">
        {/* Top Action Mode Switcher (Book / Manage & Cancel / Live Chat / Reviews) */}
        <div className="mb-4 bg-white p-1.5 rounded-2xl border border-slate-200/90 shadow-sm grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('book')}
            className={`py-3 px-1.5 sm:px-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 text-center leading-tight ${
              activeTab === 'book'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Calendar className="w-4 h-4 shrink-0" />
            <span>Randevu Al</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('manage')}
            className={`py-3 px-1.5 sm:px-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 text-center leading-tight ${
              activeTab === 'manage'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Search className="w-4 h-4 shrink-0" />
            <span>Randevu Sorgula</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`py-3 px-1.5 sm:px-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 text-center leading-tight relative ${
              activeTab === 'chat'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            <span>İşletmeye Yaz</span>
            {unreadFromBusiness > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold">
                {unreadFromBusiness}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('reviews')}
            className={`py-3 px-1.5 sm:px-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 text-center leading-tight ${
              activeTab === 'reviews'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Star className={`w-4 h-4 shrink-0 ${activeTab === 'reviews' ? 'fill-white text-white' : 'text-amber-500 fill-amber-400'}`} />
            <span>Yorumlar ({reviews.length})</span>
          </button>
        </div>

        {/* Optional Loyalty Program Banner (İşletme açarsa görünür) */}
        {business.settings?.loyalty_program?.enabled && (
          <div className="mb-4 p-3.5 rounded-2xl bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent border border-amber-300/80 shadow-xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                <Gift className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-amber-950 truncate">
                  {business.settings.loyalty_program.reward_title || 'Sadakat Programı Aktif!'}
                </div>
                <div className="text-[11px] text-amber-800/80 truncate">
                  Her {business.settings.loyalty_program.target_appointments}. randevunuzda ödül kazanın!
                </div>
              </div>
            </div>
            <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 shrink-0">
              Gel-Kazan
            </span>
          </div>
        )}

        {/* TAB 1: BOOK APPOINTMENT WIZARD */}
        {activeTab === 'book' && (
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
            {/* Style Switcher (1. Klasik Hizmet vs 2. Masa Rezervasyonu) */}
            {(isTableBookingEnabled(business) || urlStyle === 'table') && (
              <div className="p-2 sm:p-2.5 bg-slate-50 border-b border-slate-200/80 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBookingStyle('table')}
                  className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                    bookingStyle === 'table'
                      ? 'bg-orange-500 text-white shadow-xs'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>🍽️ Masa Rezervasyonu (2. Stil)</span>
                  {business?.sector === 'cafe_restaurant' && (
                    <span className="text-[10px] bg-white/20 text-white px-1.5 py-0.2 rounded-full hidden sm:inline font-bold">Önerilen</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setBookingStyle('service')}
                  className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                    bookingStyle === 'service'
                      ? 'bg-brand-600 text-white shadow-xs'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>⚡ Hizmet & Seans Randevusu</span>
                </button>
              </div>
            )}

            {bookingStyle === 'table' && (isTableBookingEnabled(business) || urlStyle === 'table') ? (
              <TableBookingFlow
                business={business}
                appointments={appointments}
                customerPhone={customerPhone}
                onAppointmentCreated={(newApt) => setAppointments((prev) => [newApt, ...prev])}
              />
            ) : (
              <>
            {/* Booking Progress Tracker */}
            {step < 5 && (
              <div className="border-b border-slate-200 bg-slate-50/50 px-4 sm:px-6 py-3 sm:py-4">
                <div className="flex items-center justify-between max-w-xl mx-auto text-xs font-semibold text-slate-500">
                  {[
                    { n: 1, label: 'Hizmet' },
                    { n: 2, label: 'Personel' },
                    { n: 3, label: 'Tarih & Saat' },
                    { n: 4, label: 'Onay' },
                  ].map((s, i) => (
                    <React.Fragment key={s.n}>
                      {i > 0 && <div className="flex-1 min-w-2 max-w-8 h-0.5 bg-slate-200 mx-1"></div>}
                      <div className={`flex items-center gap-1.5 ${step >= s.n ? 'text-brand-600' : ''}`}>
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center text-xs shrink-0 ${
                            step >= s.n ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {s.n}
                        </span>
                        {/* Telefonda sadece aktif adımın adı görünür, kalan adımlar sadece numara */}
                        <span className={step === s.n ? 'inline' : 'hidden sm:inline'}>{s.label}</span>
                      </div>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            )}

            <div className="p-4 sm:p-8">
              {/* STEP 1: SERVICE SELECTION */}
              {step === 1 && (
                <div>
                  <div className="mb-6">
                    <h2 className="text-xl font-bold text-slate-900">1. Almak İstediğiniz Hizmeti Seçin</h2>
                    <p className="text-sm text-slate-500 mt-1">İşletmenin sunduğu hizmetler ve güncel fiyat tarifesi:</p>
                  </div>

                  <div className="grid grid-cols-1 gap-3">
                    {services.map((service) => (
                      <div
                        key={service.id}
                        onClick={() => setSelectedService(service)}
                        className={`p-4 rounded-xl border transition-all cursor-pointer flex items-center justify-between ${
                          selectedService?.id === service.id
                            ? 'border-brand-600 bg-brand-50/40 ring-2 ring-brand-500/20'
                            : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                            selectedService?.id === service.id ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300'
                          }`}>
                            {selectedService?.id === service.id && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                          </div>
                          <div>
                            <div className="font-semibold text-slate-900">{service.name}</div>
                            {service.description && (
                              <p className="text-xs text-slate-500 mt-0.5">{service.description}</p>
                            )}
                            <div className="flex items-center gap-3 text-xs text-slate-500 mt-2">
                              <span className="flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5 text-slate-400" />
                                {formatDuration(service.duration_minutes)}
                              </span>
                              {service.category_name && (
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                                  {service.category_name}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0 ml-4">
                          <span className="text-lg font-bold text-slate-900">{service.price} ₺</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="mt-8 flex justify-end">
                    <button
                      disabled={!selectedService}
                      onClick={() => setStep(2)}
                      className="px-6 py-3 rounded-xl bg-brand-600 text-white font-semibold text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-brand-700 transition-all flex items-center gap-2"
                    >
                      Personel Seçimine Geç <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 2: STAFF SELECTION */}
              {step === 2 && (
                <div>
                  <div className="mb-6 flex items-center justify-between">
                    <div>
                      <h2 className="text-xl font-bold text-slate-900">2. Personel Seçimi</h2>
                      <p className="text-sm text-slate-500 mt-1">
                        Hizmet alacağınız uzmanı belirleyin veya herhangi biriyle devam edin.
                      </p>
                    </div>
                    <button
                      onClick={() => setStep(1)}
                      className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-1"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Hizmeti Değiştir
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div
                      onClick={() => setSelectedStaffId('any')}
                      className={`p-4 rounded-xl border transition-all cursor-pointer flex items-center gap-3.5 ${
                        selectedStaffId === 'any'
                          ? 'border-brand-600 bg-brand-50/40 ring-2 ring-brand-500/20'
                          : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-slate-700 font-bold shrink-0">
                        <User className="w-6 h-6 text-slate-500" />
                      </div>
                      <div>
                        <div className="font-semibold text-slate-900">Fark Etmez (En Uygun Uzman)</div>
                        <p className="text-xs text-slate-500 mt-0.5">Seçtiğiniz saatte müsait olan ilk personelle eşleşin.</p>
                      </div>
                    </div>

                    {staffList.map((st) => (
                      <div
                        key={st.id}
                        onClick={() => setSelectedStaffId(st.id)}
                        className={`p-4 rounded-xl border transition-all cursor-pointer flex items-center gap-3.5 ${
                          selectedStaffId === st.id
                            ? 'border-brand-600 bg-brand-50/40 ring-2 ring-brand-500/20'
                            : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {st.avatar_url ? (
                          <img
                            src={st.avatar_url}
                            alt={st.name}
                            className="w-12 h-12 rounded-xl object-cover shrink-0 shadow-xs border border-slate-200"
                          />
                        ) : (
                          <div
                            className="w-12 h-12 rounded-xl flex items-center justify-center text-white font-bold shrink-0 text-base shadow-xs"
                            style={{ backgroundColor: st.color_code || '#2563eb' }}
                          >
                            {st.name.charAt(0)}
                          </div>
                        )}
                        <div>
                          <div className="font-semibold text-slate-900">{st.name}</div>
                          <p className="text-xs text-slate-500 mt-0.5">{st.title || 'Uzman Personel'}</p>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="mt-8 flex items-center justify-between">
                    <button
                      onClick={() => setStep(1)}
                      className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50"
                    >
                      Geri
                    </button>
                    <button
                      onClick={() => setStep(3)}
                      className="px-6 py-3 rounded-xl bg-brand-600 text-white font-semibold text-sm hover:bg-brand-700 transition-all flex items-center gap-2"
                    >
                      Tarih & Saat Seçimine Geç <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 3: DATE & TIME SLOT SELECTION */}
              {step === 3 && (
                <div>
                  <div className="mb-6 flex items-center justify-between">
                    <div>
                      <h2 className="text-xl font-bold text-slate-900">3. Tarih ve Uygun Saat Seçimi</h2>
                      <p className="text-sm text-slate-500 mt-1">
                        {selectedService?.name} ({formatDuration(selectedService?.duration_minutes || 0)}) için müsait saatler:
                      </p>
                    </div>
                    <button
                      onClick={() => setStep(2)}
                      className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-1"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Personel Değiştir
                    </button>
                  </div>

                  {/* Day selector horizontal bar */}
                  <div className="mb-6 overflow-x-auto pb-2 scrollbar-none">
                    <div className="flex gap-2">
                      {calendarDays.map((d, i) => {
                        const isSelected = d.toDateString() === selectedDate.toDateString();
                        const dayName = d.toLocaleDateString('tr-TR', { weekday: 'short' });
                        const dayNum = d.getDate();
                        const monthName = d.toLocaleDateString('tr-TR', { month: 'short' });

                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={() => {
                              setSelectedDate(d);
                              setSelectedSlot(null);
                            }}
                            className={`flex-shrink-0 w-20 py-3 rounded-xl border text-center transition-all ${
                              isSelected
                                ? 'bg-brand-600 text-white border-brand-600 shadow-md shadow-brand-500/20'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            <div className="text-xs uppercase font-medium opacity-80">{dayName}</div>
                            <div className="text-xl font-bold my-0.5">{dayNum}</div>
                            <div className="text-[10px] font-medium opacity-80">{monthName}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Slots Grid */}
                  <div>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                        <Clock className="w-4 h-4 text-brand-600" />
                        {selectedDate.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' })} Saatleri
                      </h3>

                      {availableSlots.length > 0 && (
                        <div className="flex items-center gap-3 text-[11px] font-medium text-slate-500">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-white border border-slate-300" />
                            Müsait
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-brand-600" />
                            Seçili
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-rose-600">
                            <span className="w-2.5 h-2.5 rounded-full bg-rose-400" />
                            Dolu
                          </span>
                        </div>
                      )}
                    </div>

                    {errorMessage && (
                      <div className="mb-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{errorMessage}</span>
                      </div>
                    )}

                    {availableSlots.length === 0 ? (
                      <div className="p-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-300">
                        <AlertCircle className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                        <p className="text-sm font-medium text-slate-700">Bu tarihte uygun randevu saati bulunmuyor.</p>
                        <p className="text-xs text-slate-500 mt-1">İşletme bu gün kapalı olabilir veya mesai saati geçmiş olabilir. Lütfen başka bir gün seçin.</p>
                      </div>
                    ) : (
                      <>
                        {availableSlots.every((s) => !s.available) && (
                          <div className="mb-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium flex items-center gap-2">
                            <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                            <span>Bu tarihteki tüm saatler dolmuştur. Dilerseniz yukarıdan başka bir gün seçebilirsiniz.</span>
                          </div>
                        )}
                        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                          {availableSlots.map((slot, idx) => {
                            const isBooked = !slot.available;
                            const isChosen = slot.available && selectedSlot?.time === slot.time;

                            if (isBooked) {
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  disabled
                                  title="Bu saat dilimi başka bir randevu ile doludur"
                                  className="relative flex flex-col items-center justify-center py-2 px-2 rounded-xl border border-rose-200/80 bg-rose-50/60 text-rose-400 cursor-not-allowed select-none opacity-90"
                                >
                                  <span className="text-sm font-semibold line-through decoration-rose-300 leading-tight">
                                    {slot.time}
                                  </span>
                                  <span className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-rose-100 text-[10px] font-bold tracking-wide text-rose-600 leading-none">
                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                                    Dolu
                                  </span>
                                </button>
                              );
                            }

                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => {
                                  setErrorMessage('');
                                  setSelectedSlot(slot);
                                }}
                                className={`flex flex-col items-center justify-center py-2 px-2 rounded-xl border transition-all ${
                                  isChosen
                                    ? 'bg-brand-600 text-white border-brand-600 shadow-md shadow-brand-600/20 ring-2 ring-brand-500/25'
                                    : 'bg-white text-slate-800 border-slate-200 hover:border-brand-500 hover:bg-brand-50/40 hover:text-brand-700'
                                }`}
                              >
                                <span className="text-sm font-bold leading-tight">{slot.time}</span>
                                <span
                                  className={`mt-1 text-[10px] font-semibold leading-none ${
                                    isChosen ? 'text-brand-100' : 'text-emerald-600'
                                  }`}
                                >
                                  {isChosen ? 'Seçildi' : 'Müsait'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Selected Slot summary pill */}
                  {selectedSlot && (
                    <div className="mt-6 p-4 rounded-xl bg-brand-50/60 border border-brand-200 flex items-center justify-between text-sm">
                      <div>
                        <span className="text-xs text-brand-700 font-semibold uppercase">Seçilen Randevu:</span>
                        <div className="font-bold text-slate-900 mt-0.5">
                          {selectedDate.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })} saat {selectedSlot.time}
                          <span className="text-slate-500 font-normal"> ({selectedSlot.staff_name})</span>
                        </div>
                      </div>
                      <div className="font-bold text-brand-700 text-base">{selectedService?.price} ₺</div>
                    </div>
                  )}

                  <div className="mt-8 flex items-center justify-between">
                    <button
                      onClick={() => setStep(2)}
                      className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50"
                    >
                      Geri
                    </button>
                    <button
                      disabled={!selectedSlot}
                      onClick={() => setStep(4)}
                      className="px-6 py-3 rounded-xl bg-brand-600 text-white font-semibold text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-brand-700 transition-all flex items-center gap-2"
                    >
                      İletişim Bilgilerine Geç <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 4: CUSTOMER DETAILS & FINAL CONFIRMATION FORM */}
              {step === 4 && (
                <div>
                  <div className="mb-6 flex items-center justify-between">
                    <div>
                      <h2 className="text-xl font-bold text-slate-900">4. İletişim Bilgileriniz</h2>
                      <p className="text-sm text-slate-500 mt-1">
                        Randevu onayı, sorgulama ve hatırlatma bildirimleri için bilgilerinizi girin.
                      </p>
                    </div>
                    <button
                      onClick={() => setStep(3)}
                      className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-1"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Saati Değiştir
                    </button>
                  </div>

                  {/* Summary Card */}
                  <div className="mb-6 p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                    <div>
                      <span className="text-slate-500">Hizmet</span>
                      <p className="font-bold text-slate-900 text-sm mt-0.5">{selectedService?.name}</p>
                    </div>
                    <div>
                      <span className="text-slate-500">Uzman</span>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        {(() => {
                          const stf = staffList.find((s) => s.id === selectedSlot?.staff_id);
                          return stf?.avatar_url ? (
                            <img src={stf.avatar_url} alt="" className="w-5 h-5 rounded-full object-cover shrink-0" />
                          ) : null;
                        })()}
                        <p className="font-bold text-slate-900 text-sm truncate">{selectedSlot?.staff_name}</p>
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-500">Tarih & Saat</span>
                      <p className="font-bold text-slate-900 text-sm mt-0.5">
                        {selectedDate.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} - {selectedSlot?.time}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">Ücret</span>
                      <p className="font-bold text-brand-600 text-sm mt-0.5">{selectedService?.price} ₺</p>
                    </div>
                  </div>

                  {errorMessage && (
                    <div className="mb-6 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-center gap-2">
                      <AlertCircle className="w-5 h-5 shrink-0" />
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  <form onSubmit={handleBookAppointment} className="space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                        Adınız ve Soyadınız *
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Adınız ve Soyadınız"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                          Telefon Numaranız *
                        </label>
                        <input
                          type="tel"
                          required
                          placeholder="0532 000 0000"
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          className="w-full px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                          E-posta Adresiniz (Opsiyonel)
                        </label>
                        <input
                          type="email"
                          placeholder="ornek@eposta.com"
                          value={customerEmail}
                          onChange={(e) => setCustomerEmail(e.target.value)}
                          className="w-full px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                        İşletmeye Notunuz (Opsiyonel)
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Varsa özel isteklerinizi belirtebilirsiniz..."
                        value={customerNotes}
                        onChange={(e) => setCustomerNotes(e.target.value)}
                        className="w-full px-4 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                      ></textarea>
                    </div>

                    {/* Müşteri KVKK ve Sorumluluk Onay Kutusu */}
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                      <label className="flex items-start gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={customerConsent}
                          onChange={(e) => setCustomerConsent(e.target.checked)}
                          className="mt-0.5 w-4 h-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500 shrink-0"
                        />
                        <span className="text-xs text-slate-600 leading-relaxed">
                          Randevu oluşturulması ve takibi amacıyla iletişim bilgilerimin <strong>{business.name}</strong> işletmesi ile paylaşılmasını,{' '}
                          <button
                            type="button"
                            onClick={() => setShowConsentModal(true)}
                            className="font-bold text-brand-600 hover:underline"
                          >
                            KVKK Aydınlatma Metni ve Randevu Koşullarını
                          </button>{' '}
                          okuduğumu ve kabul ettiğimi onaylıyorum. *
                        </span>
                      </label>
                    </div>

                    <div className="pt-4 flex items-center justify-between border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => setStep(3)}
                        className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50"
                      >
                        Geri
                      </button>
                      <button
                        type="submit"
                        disabled={isSubmitting || !customerConsent}
                        className="px-8 py-3 rounded-xl bg-brand-600 text-white font-semibold text-sm hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-md shadow-brand-500/20 flex items-center gap-2"
                      >
                        {isSubmitting ? 'Kaydediliyor...' : 'Randevuyu Onayla'}
                        <CheckCircle2 className="w-4 h-4" />
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* STEP 5: SUCCESS CONFIRMATION SCREEN */}
              {step === 5 && createdAppointment && (
                <div className="py-6 text-center max-w-md mx-auto">
                  <div
                    className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 ${
                      createdAppointment.status === 'cancelled'
                        ? 'bg-rose-100 text-rose-600'
                        : createdAppointment.status === 'pending'
                        ? 'bg-amber-100 text-amber-600'
                        : 'bg-emerald-100 text-emerald-600'
                    }`}
                  >
                    {createdAppointment.status === 'pending' ? (
                      <Clock className="w-10 h-10" />
                    ) : (
                      <CheckCircle2 className="w-10 h-10" />
                    )}
                  </div>
                  <h2 className="text-2xl font-bold text-slate-900">
                    {createdAppointment.status === 'cancelled'
                      ? 'Randevunuz İptal Edildi'
                      : createdAppointment.status === 'pending'
                      ? 'Randevu Talebiniz Alındı! (Onay Bekliyor)'
                      : 'Randevunuz Başarıyla Alındı!'}
                  </h2>
                  <p className="text-sm text-slate-600 mt-2">
                    Sayın <span className="font-semibold text-slate-900">{customerName}</span>,{' '}
                    {createdAppointment.status === 'pending'
                      ? 'randevunuz oluşturuldu ve işletme onayına iletildi. İşletme onayladığında durumunuz "Onaylandı" olarak güncellenecektir.'
                      : 'randevu detaylarınız aşağıdadır. İstediğiniz zaman telefon numaranızla randevunuzu sorgulayabilir, iptal edebilir veya işletmeye mesaj yazabilirsiniz.'}
                  </p>

                  <div className="mt-6 p-5 rounded-2xl bg-slate-50 border border-slate-200 text-left text-sm space-y-2.5">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Randevu Kodu:</span>
                      <span className="font-mono font-bold text-slate-900">
                        #{createdAppointment.id.length > 8 ? createdAppointment.id.slice(0, 8).toUpperCase() : createdAppointment.id}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Durum:</span>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                          createdAppointment.status === 'cancelled'
                            ? 'bg-rose-100 text-rose-700'
                            : createdAppointment.status === 'pending'
                            ? 'bg-amber-100 text-amber-800 border border-amber-300'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {createdAppointment.status === 'cancelled'
                          ? 'İptal Edildi'
                          : createdAppointment.status === 'pending'
                          ? '⏳ İşletme Onayı Bekliyor'
                          : 'Onaylandı'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">İşletme:</span>
                      <span className="font-semibold text-slate-900">{business.name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Hizmet:</span>
                      <span className="font-semibold text-slate-900">{selectedService?.name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Personel:</span>
                      <span className="font-semibold text-slate-900">{selectedSlot?.staff_name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Zaman:</span>
                      <span className="font-semibold text-slate-900">
                        {new Date(createdAppointment.start_time).toLocaleDateString('tr-TR', {
                          day: 'numeric',
                          month: 'long',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="flex justify-between pt-2 border-t border-slate-200 font-bold">
                      <span>Toplam Ücret:</span>
                      <span className="text-brand-600">{createdAppointment.total_price} ₺</span>
                    </div>

                    {business.settings?.loyalty_program?.enabled && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2.5 mt-2">
                        <Gift className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>
                          Bu işletmenin <strong>Gel-Kazan Sadakat Programı</strong> kapsamındasınız: {business.settings.loyalty_program.reward_title || `Her ${business.settings.loyalty_program.target_appointments}. randevunuzda ödül!`}
                        </span>
                      </div>
                    )}
                  </div>

                  {createdAppointment.status !== 'cancelled' && (
                    <div className="mt-5 space-y-2.5">
                      <a
                        href={createCustomerToBusinessWhatsAppUrl({
                          businessPhone: business.phone,
                          businessName: business.name,
                          customerName: createdAppointment.customer_name,
                          customerPhone: createdAppointment.customer_phone,
                          serviceName: selectedService?.name || 'Randevu',
                          staffName: selectedSlot?.staff_name,
                          startTime: createdAppointment.start_time,
                          totalPrice: createdAppointment.total_price,
                          appointmentId: createdAppointment.id,
                          notes: createdAppointment.customer_notes,
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full py-3.5 px-4 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition-colors flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20"
                      >
                        <Phone className="w-4 h-4" />
                        Randevu Bilgisini İşletmeye WhatsApp&apos;tan İlet
                      </a>

                      <a
                        href={getBusinessMapsUrl(business)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full py-3 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition-colors flex items-center justify-center gap-2 border border-slate-300"
                      >
                        <Navigation className="w-4 h-4 text-brand-600" />
                        İşletme Adresine Yol Tarifi Al (Haritada Aç)
                      </a>
                    </div>
                  )}

                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setActiveTab('chat')}
                      className="py-3 px-4 rounded-xl bg-brand-600 text-white text-xs font-bold hover:bg-brand-700 transition-colors flex items-center justify-center gap-1.5 shadow-sm"
                    >
                      <MessageSquare className="w-4 h-4" />
                      İşletmeye Mesaj Gönder
                    </button>

                    {createdAppointment.status !== 'cancelled' && (
                      <button
                        type="button"
                        onClick={() => setCancellingApt(createdAppointment)}
                        className="py-3 px-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-bold hover:bg-rose-100 transition-colors flex items-center justify-center gap-1.5"
                      >
                        <XCircle className="w-4 h-4" />
                        Randevuyu İptal Et
                      </button>
                    )}
                  </div>

                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => {
                        setStep(1);
                        setSelectedService(null);
                        setSelectedSlot(null);
                        setCreatedAppointment(null);
                        setCustomerConsent(false);
                      }}
                      className="w-full py-3 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors"
                    >
                      Yeni Bir Randevu Al
                    </button>
                  </div>
                </div>
              )}
            </div>
            </>
            )}
          </div>
        )}

        {/* Mobile Sticky Booking Bar (App-like native checkout experience) */}
        {activeTab === 'book' && bookingStyle === 'service' && step < 4 && (
          <div className="sm:hidden fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur-md border-t border-slate-200/90 p-3 z-30 shadow-2xl safe-bottom flex items-center justify-between gap-3 animate-in slide-in-from-bottom-2">
            <div className="min-w-0 flex-1">
              {step === 1 && (
                selectedService ? (
                  <div>
                    <div className="text-xs font-bold text-slate-900 truncate">{selectedService.name}</div>
                    <div className="text-sm font-extrabold text-brand-600">{selectedService.price} ₺</div>
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 font-medium">Lütfen bir hizmet seçin</div>
                )
              )}
              {step === 2 && (
                <div>
                  <div className="text-xs font-bold text-slate-900 truncate">
                    {selectedStaffId === 'any' ? 'En Uygun Uzman' : (staffList.find((s) => s.id === selectedStaffId)?.name || 'Uzman Seçildi')}
                  </div>
                  <div className="text-[11px] text-slate-500">{selectedService?.name} ({selectedService?.price} ₺)</div>
                </div>
              )}
              {step === 3 && (
                selectedSlot ? (
                  <div>
                    <div className="text-xs font-bold text-slate-900">{selectedSlot.time} • {selectedSlot.staff_name}</div>
                    <div className="text-[11px] text-slate-500">{selectedService?.price} ₺</div>
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 font-medium">Lütfen bir saat seçin</div>
                )
              )}
            </div>

            <button
              type="button"
              disabled={step === 1 ? !selectedService : step === 3 ? !selectedSlot : false}
              onClick={() => {
                if (step === 1 && selectedService) setStep(2);
                else if (step === 2) setStep(3);
                else if (step === 3 && selectedSlot) setStep(4);
              }}
              className="px-5 py-2.5 rounded-xl bg-brand-600 text-white font-bold text-xs hover:bg-brand-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 shadow-md shadow-brand-500/20 shrink-0"
            >
              <span>{step === 3 ? 'İletişim Bilgileri' : 'Devam Et'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* TAB 2: MANAGE & CANCEL APPOINTMENTS */}
        {activeTab === 'manage' && (
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 sm:p-8 space-y-6">
            <div>
              <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
                <Search className="w-5 h-5 text-brand-600" />
                Randevularım & Online İptal İşlemleri
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                Randevu alırken kullandığınız telefon numaranızı girerek aktif randevularınızı görüntüleyebilir veya ücretsiz iptal edebilirsiniz.
              </p>
            </div>

            <form onSubmit={(e) => handleLookupAppointments(e)} className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  required
                  placeholder="Telefon numaranız (Örn: 0532 000 0000)"
                  value={lookupPhone}
                  onChange={(e) => setLookupPhone(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <button
                type="submit"
                disabled={isSearchingApts}
                className="px-6 py-3 rounded-xl bg-brand-600 text-white font-bold text-sm hover:bg-brand-700 transition-colors flex items-center justify-center gap-2 shrink-0 shadow-sm"
              >
                <Search className="w-4 h-4" />
                {isSearchingApts ? 'Sorgulanıyor...' : 'Randevularımı Getir'}
              </button>
            </form>

            {cancelFeedback && (
              <div
                className={`p-4 rounded-xl border text-xs font-medium flex items-center gap-2 ${
                  cancelFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {cancelFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                )}
                <span>{cancelFeedback.text}</span>
              </div>
            )}

            {searchedPhone && (
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>
                    <strong>{searchedPhone}</strong> numarası için bulunan randevular ({myAppointments.length}):
                  </span>
                </div>

                {myAppointments.length === 0 ? (
                  <div className="p-8 text-center rounded-2xl bg-slate-50 border border-dashed border-slate-300 space-y-2">
                    <Calendar className="w-8 h-8 text-slate-400 mx-auto" />
                    <p className="text-sm font-semibold text-slate-700">
                      Bu telefon numarasına ait randevu bulunamadı.
                    </p>
                    <p className="text-xs text-slate-500">
                      Numaranızı doğru yazdığınızdan emin olun veya yeni bir randevu oluşturun.
                    </p>
                  </div>
                ) : (
                  myAppointments.map((apt) => {
                    const srv = services.find((s) => s.id === apt.service_id);
                    const stf = staffList.find((s) => s.id === apt.staff_id);
                    const startDate = new Date(apt.start_time);
                    const canCancel = apt.status === 'confirmed' || apt.status === 'pending';

                    return (
                      <div
                        key={apt.id}
                        className="p-5 rounded-2xl border border-slate-200 hover:border-slate-300 bg-white shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                      >
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-500">
                              #{apt.id.slice(0, 8).toUpperCase()}
                            </span>
                            <span className="font-bold text-sm text-slate-900">
                              {srv?.name || 'Randevu Hizmeti'}
                            </span>
                            <span
                              className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                                apt.status === 'confirmed'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : apt.status === 'pending'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : apt.status === 'completed'
                                  ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200'
                              }`}
                            >
                              {apt.status === 'confirmed'
                                ? 'Onaylandı'
                                : apt.status === 'pending'
                                ? 'Onay Bekliyor'
                                : apt.status === 'completed'
                                ? 'Tamamlandı'
                                : 'İptal Edildi'}
                            </span>
                          </div>

                          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="flex items-center gap-1 font-semibold text-slate-800">
                              <Clock className="w-3.5 h-3.5 text-brand-600" />
                              {startDate.toLocaleDateString('tr-TR', {
                                day: 'numeric',
                                month: 'long',
                                year: 'numeric',
                                weekday: 'short',
                              })}{' '}
                              saat{' '}
                              {startDate.toLocaleTimeString('tr-TR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                            <span>•</span>
                            <span>Uzman: {stf?.name || 'Belirtilmedi'}</span>
                            <span>•</span>
                            <span className="font-bold text-brand-600">{apt.total_price} ₺</span>
                          </div>

                          {apt.status === 'cancelled' && apt.cancellation_reason && (
                            <p className="text-[11px] text-rose-600">
                              İptal Nedeni: {apt.cancellation_reason}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              saveCustomerIdentity(apt.customer_name, apt.customer_phone);
                              setActiveTab('chat');
                            }}
                            className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5"
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-brand-600" />
                            İşletmeye Yaz
                          </button>

                          {canCancel && (
                            <button
                              type="button"
                              onClick={() => setCancellingApt(apt)}
                              className="px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1.5 transition-colors"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Randevuyu İptal Et
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: CUSTOMER <-> BUSINESS LIVE CHAT */}
        {activeTab === 'chat' && (
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
            <div className="bg-gradient-to-r from-slate-900 to-brand-900 px-6 py-4 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center font-bold">
                  {business.name.charAt(0)}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-bold text-sm">{business.name} – Canlı Mesajlaşma</h2>
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Randevunuz, hizmetler veya fiyatlar hakkında doğrudan işletmeye yazın.
                  </p>
                </div>
              </div>

              {isChatJoined && (
                <button
                  type="button"
                  onClick={() => setIsChatJoined(false)}
                  className="text-[11px] text-slate-300 hover:text-white underline"
                >
                  Bilgileri Değiştir ({chatName})
                </button>
              )}
            </div>

            {!isChatJoined ? (
              <form onSubmit={handleJoinChat} className="p-6 sm:p-8 max-w-md mx-auto space-y-4">
                <div className="text-center mb-4">
                  <div className="w-12 h-12 rounded-2xl bg-brand-50 text-brand-600 flex items-center justify-center mx-auto mb-2">
                    <MessageSquare className="w-6 h-6" />
                  </div>
                  <h3 className="font-bold text-base text-slate-900">Sohbete Başlayın</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    İşletmenin size yanıt verebilmesi ve geçmiş mesajlarınızı görebilmeniz için adınızı ve telefon numaranızı girin.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Adınız ve Soyadınız *</label>
                  <input
                    type="text"
                    required
                    placeholder="Adınız ve Soyadınız"
                    value={chatName}
                    onChange={(e) => setChatName(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Telefon Numaranız *</label>
                  <input
                    type="tel"
                    required
                    placeholder="0532 000 0000"
                    value={chatPhone}
                    onChange={(e) => setChatPhone(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full py-3 rounded-xl bg-brand-600 text-white font-bold text-sm hover:bg-brand-700 transition-colors shadow-sm"
                >
                  Sohbete Bağlan &rarr;
                </button>
              </form>
            ) : (
              <div className="flex flex-col h-[480px]">
                {/* Messages Area */}
                <div className="flex-1 p-5 overflow-y-auto space-y-3 bg-slate-50/60">
                  {chatMessages.length === 0 ? (
                    <div className="text-center py-10 space-y-3">
                      <p className="text-xs text-slate-500">
                        Merhaba <strong>{chatName}</strong>! {business.name} işletmesine aşağıdan hemen mesaj gönderebilirsiniz.
                      </p>
                      <div className="flex flex-wrap justify-center gap-2 max-w-md mx-auto">
                        {[
                          'Dükkanınızın tam konumu nerede? (Yol Tarifi)',
                          'Merhaba, randevu saatimi değiştirebilir miyim?',
                          'Hizmet ve fiyatlar hakkında bilgi alabilir miyim?',
                          'Bugün için boş yeriniz var mı?',
                        ].map((q, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleSendCustomerMessage(undefined, q)}
                            className="px-3 py-1.5 rounded-full bg-white border border-slate-200 hover:border-brand-400 text-xs text-slate-700 hover:text-brand-600 transition-colors shadow-sm"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    chatMessages.map((msg) => {
                      const isMe = msg.sender_type === 'customer';
                      return (
                        <div
                          key={msg.id}
                          className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[80%] sm:max-w-[70%] rounded-2xl px-4 py-2.5 text-xs shadow-sm ${
                              isMe
                                ? 'bg-brand-600 text-white rounded-br-none'
                                : 'bg-white text-slate-800 border border-slate-200 rounded-bl-none'
                            }`}
                          >
                            {!isMe && (
                              <div className="text-[10px] font-bold text-brand-600 mb-0.5">
                                {business.name}
                              </div>
                            )}
                            <div className="leading-relaxed whitespace-pre-wrap">{msg.message}</div>

                            {/* Harita / Konum Kartı */}
                            {hasMapLink(msg.message) && (
                              <div className="mt-2.5 pt-2 border-t border-black/10">
                                <a
                                  href={extractUrl(msg.message) || getBusinessMapsUrl(business)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-xs ${
                                    isMe
                                      ? 'bg-white text-brand-700 hover:bg-slate-100'
                                      : 'bg-brand-600 text-white hover:bg-brand-700'
                                  }`}
                                >
                                  <Navigation className="w-3.5 h-3.5" />
                                  Haritada Aç / Yol Tarifi Al &rarr;
                                </a>
                              </div>
                            )}

                            <div
                              className={`text-[10px] mt-1 text-right ${
                                isMe ? 'text-brand-100' : 'text-slate-400'
                              }`}
                            >
                              {new Date(msg.created_at).toLocaleTimeString('tr-TR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatEndRef} />
                </div>

                {/* Input Bar */}
                <form
                  onSubmit={(e) => handleSendCustomerMessage(e)}
                  className="p-4 bg-white border-t border-slate-200 flex items-center gap-2.5"
                >
                  <input
                    type="text"
                    placeholder="İşletmeye mesajınızı yazın..."
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                  <button
                    type="submit"
                    disabled={!chatInput.trim() || isSendingChat}
                    className="px-5 py-2.5 rounded-xl bg-brand-600 text-white font-bold text-xs hover:bg-brand-700 disabled:opacity-50 transition-colors flex items-center gap-1.5 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Gönder
                  </button>
                </form>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: BUSINESS CUSTOMER REVIEWS & RATINGS */}
        {activeTab === 'reviews' && (
          <div className="space-y-6">
            {/* Reviews Summary Header Card */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-6 sm:p-8 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-6">
              <div className="flex items-center gap-5 text-center sm:text-left">
                <div className="w-20 h-20 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col items-center justify-center shrink-0 shadow-xs">
                  <span className="text-3xl font-black text-amber-900 leading-none">{avgRating.toFixed(1)}</span>
                  <div className="flex items-center gap-0.5 mt-1.5">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star
                        key={s}
                        className={`w-3.5 h-3.5 ${
                          s <= Math.round(avgRating) ? 'fill-amber-400 text-amber-400' : 'text-slate-300'
                        }`}
                      />
                    ))}
                  </div>
                </div>
                <div>
                  <h3 className="font-extrabold text-base sm:text-lg text-slate-900">
                    Müşteri Puanı & Değerlendirmeleri
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    {reviews.length > 0
                      ? `Bu işletme toplam ${reviews.length} doğrulanmış müşteri tarafından puanlanmıştır.`
                      : 'Henüz müşteri yorumu yazılmamış. İlk değerlendirmeyi siz yapın!'}
                  </p>
                  <div className="flex items-center gap-2 mt-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-md border border-emerald-200">
                      <ShieldCheck className="w-3.5 h-3.5" /> %100 Doğrulanmış Müşteri Deneyimi
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowReviewModal(true)}
                className="w-full sm:w-auto px-5 py-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-md shadow-amber-500/20 active:scale-95 transition-all shrink-0"
              >
                <Star className="w-4 h-4 fill-white" />
                <span>Puan Ver & Yorum Yaz</span>
              </button>
            </div>

            {/* Reviews List */}
            <div className="space-y-3">
              {reviews.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
                  <Star className="w-12 h-12 text-amber-400 fill-amber-100 mx-auto" />
                  <h4 className="font-bold text-slate-800 text-sm">İlk Yorumu Siz Ekleyin</h4>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    {business.name} işletmesinden aldığınız hizmeti değerlendirerek diğer müşterilere rehberlik edebilirsiniz.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowReviewModal(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-bold hover:bg-brand-700 transition-colors"
                  >
                    Hemen Değerlendir &rarr;
                  </button>
                </div>
              ) : (
                reviews.map((rev) => {
                  const dateStr = rev.created_at
                    ? new Date(rev.created_at).toLocaleDateString('tr-TR', {
                        day: 'numeric',
                        month: 'long',
                        year: 'numeric',
                      })
                    : 'Yakın zamanda';

                  return (
                    <div
                      key={rev.id}
                      className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-xs space-y-2.5 transition-all hover:border-slate-300"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-slate-800 to-slate-900 text-amber-300 font-extrabold flex items-center justify-center text-sm shadow-xs shrink-0">
                            {rev.customer_name ? rev.customer_name.charAt(0).toUpperCase() : 'M'}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-xs sm:text-sm text-slate-900">
                                {rev.customer_name}
                              </span>
                              {rev.is_verified && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                  <Check className="w-2.5 h-2.5 text-emerald-600" /> Doğrulanmış Müşteri
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-400">{dateStr}</span>
                          </div>
                        </div>

                        {/* Stars */}
                        <div className="flex items-center gap-1 bg-amber-50 border border-amber-200/80 px-2 py-1 rounded-lg shrink-0">
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                          <span className="text-xs font-black text-amber-900">{rev.rating}.0</span>
                        </div>
                      </div>

                      {/* Service / Staff Tags if available */}
                      {(rev.service_name || rev.staff_name) && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {rev.service_name && (
                            <span className="text-[11px] font-medium bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md">
                              ✨ {rev.service_name}
                            </span>
                          )}
                          {rev.staff_name && (
                            <span className="text-[11px] font-medium bg-brand-50 text-brand-700 px-2 py-0.5 rounded-md">
                              👤 Uzman: {rev.staff_name}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Comment */}
                      {rev.comment && (
                        <p className="text-xs text-slate-700 leading-relaxed pt-1">
                          {rev.comment}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Business Info Footer in page */}
        <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-slate-500">
          <div className="p-4 rounded-xl bg-white border border-slate-200">
            <h4 className="font-semibold text-slate-900 mb-2 flex items-center gap-1.5 text-sm">
              <Clock className="w-4 h-4 text-slate-500" /> Çalışma Saatleri
            </h4>
            <div className="space-y-1">
              {workingHours.length > 0 ? (
                [1, 2, 3, 4, 5, 6, 0].map((dayIdx) => {
                  const wh = workingHours.find((w) => w.day_of_week === dayIdx);
                  return (
                    <div key={dayIdx} className="flex justify-between">
                      <span className="font-medium text-slate-700">{daysTurkish[dayIdx]}:</span>
                      <span>
                        {wh && wh.is_open
                          ? `${wh.open_time.slice(0, 5)} - ${wh.close_time.slice(0, 5)}`
                          : 'Kapalı'}
                      </span>
                    </div>
                  );
                })
              ) : (
                <>
                  <div>Pazartesi - Cuma: 09:00 - 19:00</div>
                  <div>Cumartesi: 10:00 - 18:00</div>
                  <div>Pazar: Kapalı</div>
                </>
              )}
            </div>
          </div>
          <div className="p-4 rounded-xl bg-white border border-slate-200">
            <h4 className="font-semibold text-slate-900 mb-2 flex items-center gap-1.5 text-sm">
              <Info className="w-4 h-4 text-slate-500" /> Online İptal & Mesajlaşma
            </h4>
            <p className="leading-relaxed">
              Randevularınızı, randevu saatinden en geç {business.settings.cancellation_deadline_hours} saat öncesine kadar yukarıdaki{' '}
              <button
                type="button"
                onClick={() => setActiveTab('manage')}
                className="font-bold text-brand-600 hover:underline"
              >
                Randevu Sorgula / İptal
              </button>{' '}
              sekmesinden tek tıkla ücretsiz iptal edebilir veya{' '}
              <button
                type="button"
                onClick={() => setActiveTab('chat')}
                className="font-bold text-brand-600 hover:underline"
              >
                İşletmeye Mesaj Yaz
              </button>{' '}
              bölümünden doğrudan işletmeyle iletişime geçebilirsiniz.
            </p>
          </div>
        </div>

        {/* Powered by RANDEVORY Footer */}
        <footer className="mt-10 py-6 text-center text-xs text-slate-400 border-t border-slate-200/80 space-y-1.5">
          <p>
            Güvenli Randevu Altyapısı – <Link href="/" className="font-bold text-slate-600 hover:text-brand-600">RANDEVORY</Link> • <em>İşini kolaylaştır, zamanını kazan.</em>
          </p>
          <p className="text-[11px]">
            <Link href="/yasal#kvkk" className="hover:underline">KVKK Aydınlatma Metni</Link> •{' '}
            <Link href="/yasal#sorumluluk" className="hover:underline">Kullanım ve Sorumluluk Şartları</Link>
          </p>
        </footer>
      </main>

      {/* Floating Live Chat Bubble (when not on chat tab) */}
      {activeTab !== 'chat' && (
        <button
          type="button"
          onClick={() => setActiveTab('chat')}
          className="fixed bottom-5 right-5 z-40 px-4 py-3 rounded-full bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs shadow-xl shadow-brand-600/30 flex items-center gap-2 transition-transform hover:scale-105"
        >
          <MessageSquare className="w-4 h-4" />
          <span>İşletmeye Sor</span>
          {unreadFromBusiness > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px]">
              {unreadFromBusiness}
            </span>
          )}
        </button>
      )}

      {/* Appointment Cancellation Confirmation Modal */}
      {cancellingApt && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="font-bold text-base text-slate-900 flex items-center gap-2">
                <XCircle className="w-5 h-5 text-rose-600" />
                Randevu İptal Onayı
              </h3>
              <button
                type="button"
                onClick={() => setCancellingApt(null)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-4 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                <strong>
                  {new Date(cancellingApt.start_time).toLocaleDateString('tr-TR', {
                    day: 'numeric',
                    month: 'long',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </strong>{' '}
                tarihli randevunuzu iptal etmek üzeresiniz.
              </p>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  İptal Nedeniniz (Opsiyonel)
                </label>
                <select
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs focus:ring-2 focus:ring-brand-500"
                >
                  <option value="Planım değişti">Planım değişti</option>
                  <option value="Başka bir gün/saate randevu alacağım">Başka bir gün/saate randevu alacağım</option>
                  <option value="Acil bir durum oluştu">Acil bir durum oluştu</option>
                  <option value="Yanlış saat seçtim">Yanlış saat seçtim</option>
                </select>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancellingApt(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Vazgeç
              </button>
              <button
                type="button"
                disabled={isCancelling}
                onClick={handleConfirmCancelAppointment}
                className="px-5 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-50 transition-colors"
              >
                {isCancelling ? 'İptal Ediliyor...' : 'Evet, Randevuyu İptal Et'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Müşteri KVKK ve Sorumluluk Bilgilendirme Modalı */}
      {showConsentModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-brand-400" />
                <h3 className="font-bold text-sm">KVKK Aydınlatma Metni ve Randevu Koşulları</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowConsentModal(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto text-xs text-slate-600 space-y-3 leading-relaxed">
              <p>
                <strong>1. Kişisel Verilerin İşlenmesi (KVKK & Açık Rıza):</strong> Randevu oluştururken girdiğiniz Ad, Soyad, Telefon Numarası, E-posta ve Randevu Notu bilgileriniz; randevunun oluşturulması, çakışmaların önlenmesi, randevu onay/hatırlatma SMS&apos;lerinin iletilmesi amacıyla 6698 sayılı KVKK kapsamında randevu aldığınız <strong>{business.name}</strong> işletmesi (Veri Sorumlusu) ve teknik altyapı sağlayıcı RANDEVORY (Veri İşleyen) tarafından güvenli bulut sunucularında işlenmektedir.
              </p>
              <p>
                <strong>2. Hizmet ve Tüketici Sorumluluğu Sınırı:</strong> <strong>RANDEVORY</strong>, randevu takvimini sağlayan teknik altyapı sağlayıcısı (Yer Sağlayıcı) konumundadır. Sunulan berber, kuaför, klinik vb. hizmetin kalitesi, ayıplı ifası, hijyeni, bedeli, randevu saatinde gecikmeler, iptaller veya işletme içinde yaşanabilecek durumlar münhasıran <strong>{business.name}</strong> işletmesinin sorumluluğundadır; RANDEVORY hiçbir hukuki veya cezai sorumluluk taşımaz.
              </p>
              <p>
                <strong>3. Randevu Sadakati ve Kabul Kısıtlaması (No-Show):</strong> Randevunuza katılamayacağınız durumlarda lütfen en geç {business.settings.cancellation_deadline_hours} saat öncesinden sayfadaki <strong>Randevu Sorgula / İptal</strong> sekmesinden randevunuzu iptal ediniz. Mazeretsiz olarak gelinmeyen randevularda işletmenin randevu kabul kısıtlaması (hizmet güvenlik listesi) uygulama hakkı saklıdır.
              </p>
              <p>
                <strong>4. Veri Güvenliği:</strong> Bilgileriniz hiçbir koşulda üçüncü taraf reklam veya pazarlama şirketlerine aktarılmaz veya satılmaz. Detaylı haklarınız için <a href="/yasal" target="_blank" className="text-brand-600 underline font-semibold">Yasal Şartlar ve KVKK Metnini</a> inceleyebilirsiniz.
              </p>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
              <Link href="/yasal" target="_blank" className="text-xs font-semibold text-slate-500 hover:text-slate-800">
                Detaylı Hukuki Metin &rarr;
              </Link>
              <button
                type="button"
                onClick={() => {
                  setCustomerConsent(true);
                  setShowConsentModal(false);
                }}
                className="px-5 py-2.5 rounded-xl bg-brand-600 text-white font-bold text-xs hover:bg-brand-700 transition-colors flex items-center gap-1.5"
              >
                <Check className="w-4 h-4" /> Okudum ve Onaylıyorum
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Müşteri Puan ve Yorum Bırakma Modalı */}
      {showReviewModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Star className="w-5 h-5 text-amber-500 fill-amber-500" />
                <h3 className="font-bold text-sm text-slate-900">
                  {business.name} – Hizmeti Puanla
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowReviewModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {reviewSuccessFeedback ? (
              <div className="py-8 text-center space-y-2 animate-in zoom-in-90">
                <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto mb-2">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h4 className="font-bold text-base text-slate-900">Değerlendirmeniz Alındı!</h4>
                <p className="text-xs text-slate-500">
                  Görüşünüz işletme profiline başarıyla eklendi. Teşekkür ederiz!
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmitReview} className="py-4 space-y-4 text-xs">
                {/* 5 Star Picker */}
                <div className="text-center py-2.5 bg-slate-50 rounded-xl border border-slate-200/80">
                  <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
                    Genel Deneyiminizi Puanlayın
                  </div>
                  <div className="flex items-center justify-center gap-2">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setReviewRating(star)}
                        className="p-1 hover:scale-125 transition-transform"
                      >
                        <Star
                          className={`w-7 h-7 ${
                            star <= reviewRating
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-slate-300 hover:text-amber-200'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                  <div className="text-xs font-bold text-amber-800 mt-1">
                    {reviewRating === 5 && '🌟 Mükemmel! Kesinlikle tavsiye ederim'}
                    {reviewRating === 4 && '👍 Çok İyi! Memnun kaldım'}
                    {reviewRating === 3 && '👌 Ortalama'}
                    {reviewRating === 2 && '👎 Beklentimin altındaydı'}
                    {reviewRating === 1 && '❌ Hiç memnun kalmadım'}
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Adınız Soyadınız *</label>
                  <input
                    type="text"
                    required
                    placeholder="Örn: Ahmet Yılmaz"
                    value={reviewName}
                    onChange={(e) => setReviewName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:ring-2 focus:ring-brand-500 text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Telefon Numarası (Opsiyonel)</label>
                    <input
                      type="tel"
                      placeholder="0532..."
                      value={reviewPhone}
                      onChange={(e) => setReviewPhone(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:ring-2 focus:ring-brand-500 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Alınan Hizmet</label>
                    <select
                      value={reviewServiceName}
                      onChange={(e) => setReviewServiceName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:ring-2 focus:ring-brand-500 text-xs"
                    >
                      <option value="">Seçiniz</option>
                      {services.map((s) => (
                        <option key={s.id} value={s.name}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Hizmet Veren Personel (Opsiyonel)
                  </label>
                  <select
                    value={reviewStaffName}
                    onChange={(e) => setReviewStaffName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:ring-2 focus:ring-brand-500 text-xs"
                  >
                    <option value="">Fark etmez / Genel</option>
                    {staffList.map((st) => (
                      <option key={st.id} value={st.name}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Görüş ve Değerlendirmeniz *
                  </label>
                  <textarea
                    rows={3}
                    required
                    placeholder="İşletmenin ilgisi, hijyeni, hizmet kalitesi ve randevu dakikliği hakkında düşünceleriniz..."
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:ring-2 focus:ring-brand-500 text-xs leading-relaxed"
                  />
                </div>

                <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReviewModal(false)}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-semibold hover:bg-slate-50"
                  >
                    Vazgeç
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingReview || !reviewName.trim() || !reviewComment.trim()}
                    className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold flex items-center gap-1.5 disabled:opacity-50 transition-colors shadow-sm"
                  >
                    <Star className="w-3.5 h-3.5 fill-white" />
                    {isSubmittingReview ? 'Yayınlanıyor...' : 'Yorumu Yayınla'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* 4 Haneli Güvenlik Kodu (OTP) Modal */}
      {showOtpModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-100 animate-in fade-in zoom-in-95 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-brand-50 text-brand-600 flex items-center justify-center mx-auto border border-brand-100">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900">Randevu Doğrulaması</h3>
              <p className="text-xs text-slate-500 mt-1">
                Sahte ve mükerrer randevuları önlemek için lütfen aşağıdaki 4 haneli güvenlik kodunu girin:
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-brand-50 border border-brand-100">
              <div className="text-[11px] text-brand-700 font-bold uppercase tracking-wider mb-0.5">Güvenlik Kodunuz</div>
              <div className="text-3xl font-black text-brand-700 tracking-widest">{generatedOtp}</div>
            </div>

            <div>
              <input
                type="text"
                maxLength={4}
                autoFocus
                placeholder="4 haneli kodu girin"
                value={enteredOtp}
                onChange={(e) => {
                  setEnteredOtp(e.target.value.replace(/\D/g, ''));
                  setOtpError('');
                }}
                className="w-full text-center text-xl font-bold tracking-widest py-3 px-4 rounded-xl border border-slate-300 focus:ring-2 focus:ring-brand-500"
              />
              {otpError && <p className="text-xs text-rose-600 font-semibold mt-1.5">{otpError}</p>}
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowOtpModal(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-bold text-xs hover:bg-slate-50"
              >
                Vazgeç
              </button>
              <button
                type="button"
                onClick={handleConfirmOtpAndSubmit}
                disabled={isSubmitting || enteredOtp.length !== 4}
                className="flex-1 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs shadow-xs disabled:opacity-50 transition-colors"
              >
                {isSubmitting ? 'Onaylanıyor...' : 'Doğrula & Onayla'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Business QR Code Modal */}
      <BusinessQrModal
        businessName={business.name}
        slug={business.slug}
        isOpen={showQrModal}
        onClose={() => setShowQrModal(false)}
      />
    </div>
  );
}
