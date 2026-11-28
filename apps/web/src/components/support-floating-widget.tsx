'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import {
  solveSupportQuery,
  SUPPORT_AGENTS,
  SupportAgent,
  getRandomSupportAgent,
  getInitialBotMessage,
  formatConversationalAgentReply,
} from '@/lib/support-ai-brain';
import {
  Headset,
  X,
  Send,
  PlusCircle,
  ImagePlus,
  CheckCircle2,
  RotateCcw,
  UserCheck,
  ChevronRight,
  Check,
  CheckCheck,
  Star,
  ShieldCheck,
} from 'lucide-react';

export interface SupportChatMessage {
  sender: 'user' | 'admin' | 'ai' | 'system';
  agent_name?: string;
  text: string;
  image_url?: string | null;
  created_at: string;
  options?: Array<{ id: string; label: string }>;
  showEscalationButtons?: boolean;
  isRatingCard?: boolean;
  ratingScore?: number;
  ratingComment?: string;
}

export interface SupportTicketRow {
  id: string;
  sender_name: string;
  sender_contact: string;
  category: string;
  subject: string;
  message: string;
  reported_business_slug: string | null;
  status: 'open' | 'answered' | 'closed';
  admin_reply: string | null;
  messages?: SupportChatMessage[];
  is_taken_over?: boolean;
  replied_at: string | null;
  created_at: string;
  access_token?: string;
}

const ACTIVE_TICKET_STORAGE_KEY = 'randevory_live_support_v3';
const ACTIVE_TICKET_TOKEN_KEY = 'randevory_live_support_token_v3';
const ASSIGNED_AGENT_KEY = 'randevory_assigned_agent_id_v3';

function extractAgentFromTicket(ticket: SupportTicketRow | null | undefined): SupportAgent | null {
  if (!ticket || !Array.isArray(ticket.messages)) return null;
  // Sondan başa doğru biletteki mevcut temsilciyi bul (Zeynep bağlandıysa Zeynep kalsın)
  for (let i = ticket.messages.length - 1; i >= 0; i--) {
    const msg = ticket.messages[i];
    if (msg?.agent_name) {
      const byName = SUPPORT_AGENTS.find(
        (a) => a.name.toLowerCase() === msg.agent_name!.trim().toLowerCase()
      );
      if (byName) return byName;
    }
    if (msg?.sender === 'system' && typeof msg.text === 'string') {
      const joinMatch = msg.text.match(/Müşteri Temsilcisi\s+([^\s]+)\s+görüşmeye bağlandı/i);
      if (joinMatch?.[1]) {
        const byJoin = SUPPORT_AGENTS.find(
          (a) => a.name.toLowerCase() === joinMatch[1].trim().toLowerCase()
        );
        if (byJoin) return byJoin;
      }
    }
  }
  return null;
}

const MAIN_AI_CHOICES = [
  { id: 'menu_app_error', label: '🛠️ Sitede / Uygulamada Hata Alıyorum' },
  { id: 'menu_password', label: '🔑 Şifremi Yenileyemiyorum / Giriş Sorunu' },
  { id: 'menu_link', label: '🔗 İşletme Linkim Bozuk / Açılmıyor' },
  { id: 'menu_booking', label: '📅 Randevu Alma veya İptal Sorunu' },
  { id: 'menu_qr_wp', label: '📱 QR Kod, Afiş veya WhatsApp Sorusu' },
  { id: 'menu_billing', label: '💳 Paketler & Ödeme İşlemleri' },
  { id: 'connect_human', label: '👩‍💼 Canlı Müşteri Temsilcisine Bağlan' },
];

const SUB_AI_CHOICES: Record<string, { reply: string; options: Array<{ id: string; label: string }> }> = {
  menu_app_error: {
    reply: 'Hangi kısımda hata yaşıyorsunuz? Lütfen aşağıdan tıklayarak seçin veya mesaj olarak yazın:',
    options: [
      { id: 'ans_link_broken', label: '🔗 İşletme adı/linki değiştirdim, sayfa bulunamadı diyor' },
      { id: 'ans_calendar_empty', label: '⏰ Takvimde randevu saatleri kapalı / görünmüyor' },
      { id: 'ans_staff_limit', label: '👥 Personel veya hizmet eklerken uyarı alıyorum' },
      { id: 'connect_human', label: '👩‍💼 Canlı Müşteri Temsilcisine Bağlan' },
    ],
  },
  menu_booking: {
    reply: 'Randevularla ilgili hangi konuda yardım istersiniz?',
    options: [
      { id: 'ans_cancel_apt', label: '❌ Aldığım randevuyu nasıl iptal ederim?' },
      { id: 'ans_slot_taken', label: '📅 İstediğim saat listede neden çıkmıyor?' },
      { id: 'connect_human', label: '👩‍💼 Müşteri Temsilcisine Bağlan' },
    ],
  },
};

const AI_DETAILED_ANSWERS: Record<string, string> = {
  menu_password:
    '🔑 **Şifre Yenileme & Giriş Çözümü:**\n\n1. Giriş ekranındaki (/login) **"Şifremi Unuttum"** butonuna tıklayarak e-postanıza sıfırlama bağlantısı gönderebilirsiniz.\n2. Eğer bağlantı gelmediyse veya hata alıyorsanız aşağıdaki kutudan mesajınızı yazın; destek ekibimiz size buradan doğrudan yardımcı olacaktır!',
  menu_link:
    '🔗 **İşletme Linki (Bağlantı) Çözümü:**\n\n1. İşletmem > **İşletme Ayarları** sayfasından linkinizi kontrol edip kaydedebilirsiniz.\n2. Eğer linkinizi bulamıyorsanız veya bozuk görünüyorsa aşağıdaki kutudan yazın; çalışan güncel bağlantınızı hemen buradan iletelim!',
  ans_link_broken:
    '🔗 **İşletme Bağlantısı Hatası:**\n\nİşletme adını değiştirdiğinizde Türkçe karakterlerden kaynaklanan bağlantı sorunu sistemimizde otomatik onarılmıştır. Hala açılmıyorsa aşağıya mesajınızı yazın, bağlantınızı anında kontrol edelim.',
  ans_calendar_empty:
    '⏰ **Takvimde Saat Görünmeme Çözümü:**\n\n• **İşletme Ayarları > Çalışma Saatleri** kısmında günlerin "Açık" olduğundan emin olun.\n• **Personel Yönetimi** kısmında en az 1 personelinizin hizmetlerle eşleşmiş olması gerekir.\n• Durum devam ederse aşağıdan bize yazabilirsiniz, hemen kontrol edelim!',
  ans_staff_limit:
    '👥 **Personel & Hizmet Limitleri:**\n\nÜcretsiz pakette 1 personel ve 5 hizmet tanımlanabilir. Limitinizi artırmak için **Abonelik & Lisans** sayfasından üst pakete geçebilir veya bize buradan yazabilirsiniz.',
  ans_cancel_apt:
    '❌ **Randevu İptali:**\n\nRandevu aldığınız işletmenin sayfasına girip **"Randevu Sorgula / İptal"** sekmesine tıklayın, telefon numaranızı yazarak randevunuzu anında iptal edebilirsiniz.',
  ans_slot_taken:
    '📅 **Müsait Saatler:**\n\nDolu olan saatler çakışma önleme motoru tarafından otomatik gizlenir. Farklı bir gün veya "Fark Etmez (İlk Müsait Uzman)" seçeneğini deneyebilirsiniz.',
  menu_qr_wp:
    '📱 **QR Kod, Vitrin Afişi & WhatsApp:**\n\n• İşletme Tablosunun sol menüsündeki **"QR Kod"** butonundan baskıya hazır vitrin afişinizi indirebilirsiniz.\n• Randevu alındığında veya onaylandığında çıkan yeşil **WhatsApp** butonuyla hazır mesajı tek tuşla gönderebilirsiniz.',
  menu_billing:
    '💳 **Paketler & Abonelik:**\n\nİşletmem > **Abonelik & Lisans** menüsünden Standart, Profesyonel veya Kurumsal paketlere geçiş yapabilirsiniz. Özel kampanya veya paket tanımlaması için bize buradan yazabilirsiniz.',
};

async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1000;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(ev.target?.result as string);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = () => reject(new Error('Görsel okunamadı.'));
      img.src = ev.target?.result as string;
    };
    reader.onerror = () => reject(new Error('Dosya okunamadı.'));
    reader.readAsDataURL(file);
  });
}

function playNotificationChime() {
  try {
    const AudioContextClass =
      typeof window !== 'undefined'
        ? window.AudioContext || (window as any).webkitAudioContext
        : null;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    // Gentle modern bell chime (659.25Hz E5 -> 880Hz A5)
    osc.frequency.setValueAtTime(659.25, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.12);

    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.6);

    setTimeout(() => {
      try {
        ctx.close().catch(() => {});
      } catch {}
    }, 1000);
  } catch {
    // Graceful fallback
  }
}

export function SupportFloatingWidget() {
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname() || '';

  const isMerchantBookingPage =
    Boolean(pathname) &&
    !pathname.startsWith('/dashboard') &&
    pathname !== '/' &&
    pathname !== '/login' &&
    pathname !== '/register' &&
    pathname !== '/forgot-password' &&
    pathname !== '/reset-password' &&
    pathname !== '/create-business' &&
    pathname !== '/nasil-kullanilir' &&
    pathname !== '/yasal';

  const inDashboard = pathname.startsWith('/dashboard');
  const inMessages = pathname.startsWith('/dashboard/messages');
  const [mobileWidgetDismissed, setMobileWidgetDismissed] = useState(false);

  // Global announcement banner
  const [announcementActive, setAnnouncementActive] = useState(false);
  const [announcementText, setAnnouncementText] = useState('');
  const [bannerDismissed, setBannerDismissed] = useState(false);

  // User identity
  const [senderName, setSenderName] = useState('Ziyaretçi Kullanıcı');
  const [senderContact, setSenderContact] = useState('Web Sohbet');
  const [lastSelectedTopic, setLastSelectedTopic] = useState('Canlı Destek Görüşmesi');
  const [lastCategory, setLastCategory] = useState<'support' | 'complaint' | 'billing'>('support');

  // Assigned Agent - ONLY assigned when user connects to a representative!
  const [assignedAgent, setAssignedAgent] = useState<SupportAgent | null>(null);
  const assignedAgentRef = useRef<SupportAgent | null>(null);

  const syncAssignedAgent = useCallback((agent: SupportAgent | null) => {
    assignedAgentRef.current = agent;
    setAssignedAgent(agent);
    if (typeof window !== 'undefined') {
      if (agent) {
        localStorage.setItem(ASSIGNED_AGENT_KEY, agent.id);
      } else {
        localStorage.removeItem(ASSIGNED_AGENT_KEY);
      }
    }
  }, []);

  // Hydrate assignedAgent safely on client mount (prevents SSR null mismatch)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem(ASSIGNED_AGENT_KEY);
      if (saved) {
        const found = SUPPORT_AGENTS.find((a) => a.id === saved) || null;
        if (found) {
          assignedAgentRef.current = found;
          setAssignedAgent(found);
        }
      }
    }
  }, []);

  const [isAgentTyping, setIsAgentTyping] = useState(false);
  const [readMessageTimestamps, setReadMessageTimestamps] = useState<string[]>([]);
  const typingTimerRef = useRef<any>(null);
  const readTimerRef = useRef<any>(null);

  // Initial stage local messages (before activeTicket)
  const [localMessages, setLocalMessages] = useState<SupportChatMessage[]>(() => [
    getInitialBotMessage(),
  ]);

  // Active Database Ticket (once escalated or connected to human representative)
  const [activeTicket, setActiveTicket] = useState<SupportTicketRow | null>(null);
  const [inputText, setInputText] = useState('');
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  // Fullscreen Image Lightbox
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  // Minimized notification & sound state
  const [hasUnreadMessage, setHasUnreadMessage] = useState(false);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const lastAdminMsgCountRef = useRef<number>(-1);

  // Inactivity timeout & Rating state
  const [selectedRating, setSelectedRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [ratingNote, setRatingNote] = useState('');
  const [ratingSubmitted, setRatingSubmitted] = useState(false);
  const [showRatingModal, setShowRatingModal] = useState(false);
  const [isTerminatedByAgent, setIsTerminatedByAgent] = useState(false);
  const inactivityTimerRef = useRef<any>(null);
  const hasTriggeredInactivityEndRef = useRef(false);

  
  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const scrollToBottom = useCallback((smooth = true) => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'end' });
    } else if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
  }, []);

  const getStoredTicketToken = useCallback((ticket?: SupportTicketRow | null): string => {
    if (ticket?.access_token) return ticket.access_token;
    if (typeof window !== 'undefined') {
      return localStorage.getItem(ACTIVE_TICKET_TOKEN_KEY) || '';
    }
    return '';
  }, []);

  const fetchActiveTicketById = useCallback(async (ticketId: string, explicitToken?: string) => {
    const token = explicitToken ?? (typeof window !== 'undefined' ? localStorage.getItem(ACTIVE_TICKET_TOKEN_KEY) || '' : '');
    if (!token) {
      if (typeof window !== 'undefined') {
        localStorage.removeItem(ACTIVE_TICKET_STORAGE_KEY);
      }
      return;
    }
    const supabase = createClient();
    const { data } = await supabase.rpc('support_get_ticket', {
      p_ticket_id: ticketId,
      p_access_token: token,
    });

    if (data && (data as any).id) {
      const ticketRow = data as SupportTicketRow;
      setActiveTicket(ticketRow);
      const ticketAgent = extractAgentFromTicket(ticketRow);
      if (ticketAgent && assignedAgentRef.current?.id !== ticketAgent.id) {
        syncAssignedAgent(ticketAgent);
      }
    } else if (typeof window !== 'undefined') {
      localStorage.removeItem(ACTIVE_TICKET_STORAGE_KEY);
      localStorage.removeItem(ACTIVE_TICKET_TOKEN_KEY);
    }
  }, [syncAssignedAgent]);

  const triggerInactivityEnd = useCallback(async () => {
    if (hasTriggeredInactivityEndRef.current) return;
    if (isTerminatedByAgent || activeTicket?.status === 'closed' || ratingSubmitted) return;
    hasTriggeredInactivityEndRef.current = true;

    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }
    const repName =
      extractAgentFromTicket(activeTicket)?.name ||
      assignedAgentRef.current?.name ||
      assignedAgent?.name ||
      'Müşteri Temsilcisi';
    const nowIso = new Date().toISOString();

    const timeoutMsg: SupportChatMessage = {
      sender: 'admin',
      agent_name: repName,
      text: 'Uzun süredir sizden bir yanıt alamadım. Başka bir sorunuz veya desteğe ihtiyacınız kalmadıysa görüşmeyi sonlandırıyorum. Hizmetimizi 1-5 yıldızla değerlendirebilirseniz çok seviniriz! İyi günler dilerim 😊',
      created_at: nowIso,
    };

    setIsTerminatedByAgent(true);
    setShowRatingModal(true);

    if (activeTicket?.id) {
      try {
        const supabase = createClient();
        const token = getStoredTicketToken(activeTicket);
        await supabase.rpc('support_send_agent_auto_reply', {
          p_ticket_id: activeTicket.id,
          p_reply: timeoutMsg.text,
          p_agent_name: repName,
          p_access_token: token,
        });

        await supabase.rpc('support_close_own_ticket', {
          p_ticket_id: activeTicket.id,
          p_access_token: token,
        });

        await fetchActiveTicketById(activeTicket.id, token);
      } catch (e) {
        console.error('Inactivity timeout update error:', e);
      }
    } else {
      setLocalMessages((prev) => [...prev, timeoutMsg]);
    }
    setTimeout(() => scrollToBottom(true), 60);
  }, [assignedAgent?.name, activeTicket, isTerminatedByAgent, ratingSubmitted, fetchActiveTicketById, getStoredTicketToken, scrollToBottom]);

  const resetInactivityTimer = useCallback(() => {
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
    }
    inactivityTimerRef.current = setTimeout(() => {
      triggerInactivityEnd();
    }, 5 * 60 * 1000);
  }, [triggerInactivityEnd]);

  const handleSendRating = async () => {
    setRatingSubmitted(true);
    setShowRatingModal(false);
    const feedbackSummary = `${selectedRating} Yıldız ${selectedTags.length > 0 ? `(${selectedTags.join(', ')})` : ''}${ratingNote ? ` - "${ratingNote}"` : ''}`;

    if (activeTicket?.id) {
      try {
        const supabase = createClient();
        const token = getStoredTicketToken(activeTicket);
        await supabase.rpc('support_close_own_ticket', {
          p_ticket_id: activeTicket.id,
          p_access_token: token,
          p_rating_summary: feedbackSummary,
        });
      } catch (e) {
        console.error('Save rating error:', e);
      }
    }
  };

  const handleCustomerEndConversation = async () => {
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
    }
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
    }
    setIsAgentTyping(false);

    const repName =
      extractAgentFromTicket(activeTicket)?.name ||
      assignedAgentRef.current?.name ||
      assignedAgent?.name ||
      'Müşteri Temsilcisi';
    const nowIso = new Date().toISOString();

    const endMsg: SupportChatMessage = {
      sender: 'admin',
      agent_name: repName,
      text: `Görüşmeyi sonlandırdınız. Size yardımcı olmaktan memnuniyet duydum! Hizmet kalitemizi artırmak için lütfen müşteri temsilciniz ${repName}'i aşağıdaki yıldızlarla değerlendiriniz. İyi günler dilerim 😊`,
      created_at: nowIso,
    };

    setIsTerminatedByAgent(true);
    setShowRatingModal(true);

    if (activeTicket?.id) {
      try {
        const supabase = createClient();
        const token = getStoredTicketToken(activeTicket);
        await supabase.rpc('support_send_agent_auto_reply', {
          p_ticket_id: activeTicket.id,
          p_reply: endMsg.text,
          p_agent_name: repName,
          p_access_token: token,
        });

        await supabase.rpc('support_close_own_ticket', {
          p_ticket_id: activeTicket.id,
          p_access_token: token,
        });

        await fetchActiveTicketById(activeTicket.id, token);
      } catch (e) {
        console.error('Customer end conversation error:', e);
      }
    } else {
      setLocalMessages((prev) => [...prev, endMsg]);
    }
    setTimeout(() => scrollToBottom(true), 60);
  };




  useEffect(() => {
    const supabase = createClient();

    async function loadInitial() {
      const { data: settingsData } = await supabase
        .from('platform_settings')
        .select('*')
        .eq('id', 'global')
        .maybeSingle();

      if (settingsData) {
        setAnnouncementActive(Boolean(settingsData.announcement_active));
        setAnnouncementText(settingsData.announcement_text || '');
      }

      const savedTicketId =
        typeof window !== 'undefined' ? localStorage.getItem(ACTIVE_TICKET_STORAGE_KEY) : null;

      if (savedTicketId) {
        await fetchActiveTicketById(savedTicketId);
      }

      const { data: authData } = await supabase.auth.getUser();
      if (authData?.user) {
        const metaName =
          (authData.user.user_metadata?.full_name as string) ||
          authData.user.email?.split('@')[0] ||
          'Kullanıcı';
        setSenderName(metaName);
        if (authData.user.email) {
          setSenderContact(authData.user.email);
        }
      }
    }

    loadInitial();
  }, [fetchActiveTicketById]);

  // Poll active ticket every 3 seconds when widget is open so live replies appear
  useEffect(() => {
    if (!isOpen || !activeTicket?.id) return;
    const timer = setInterval(() => {
      fetchActiveTicketById(activeTicket.id);
    }, 3000);
    return () => clearInterval(timer);
  }, [isOpen, activeTicket?.id, fetchActiveTicketById]);

  const displayedMessages: SupportChatMessage[] = React.useMemo(() => {
    if (activeTicket) {
      if (Array.isArray(activeTicket.messages) && activeTicket.messages.length > 0) {
        return activeTicket.messages.filter((m: any) => !m.isRatingCard && m.text !== 'Destek Değerlendirmesi');
      }
      const fallback: SupportChatMessage[] = [
        {
          sender: 'user',
          text: activeTicket.message,
          created_at: activeTicket.created_at,
        },
      ];
      if (activeTicket.admin_reply) {
        fallback.push({
          sender: 'admin',
          agent_name: assignedAgent?.name || 'Müşteri Temsilcisi',
          text: activeTicket.admin_reply,
          created_at: activeTicket.replied_at || activeTicket.created_at,
        });
      }
      return fallback;
    }
    return localMessages.filter((m: any) => !m.isRatingCard && m.text !== 'Destek Değerlendirmesi');
  }, [activeTicket, localMessages, assignedAgent?.name]);

  // 5 Dakikalık Cevapsızlık / Hareketsizlik Kontrolü
  // Eğer son mesaj temsilciden gelmişse ve müşteri 5 dakika boyunca yanıt vermezse otomatik sonlandırılır.
  useEffect(() => {
    if (isTerminatedByAgent || activeTicket?.status === 'closed' || ratingSubmitted) {
      if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
      return;
    }

    if (!displayedMessages || displayedMessages.length === 0) return;
    const lastMsg = displayedMessages[displayedMessages.length - 1];

    // Hem setTimeout hem de her 10 saniyede bir çalışan interval ile 5 dakikalık süreyi KESİN garantiye al
    let interval: any = null;

    if (lastMsg.sender === 'admin' && !lastMsg.isRatingCard) {
      const checkAndTrigger = () => {
        const msgTime = new Date(lastMsg.created_at || Date.now()).getTime();
        const now = Date.now();
        const elapsed = isNaN(msgTime) ? 0 : now - msgTime;
        const FIVE_MINUTES = 5 * 60 * 1000;

        if (elapsed >= FIVE_MINUTES) {
          triggerInactivityEnd();
          return true;
        }
        return false;
      };

      // Sayfa açıldığında veya mesaj güncellendiğinde hemen kontrol et
      const alreadyEnded = checkAndTrigger();
      if (!alreadyEnded) {
        if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
        const msgTime = new Date(lastMsg.created_at || Date.now()).getTime();
        const elapsed = isNaN(msgTime) ? 0 : Date.now() - msgTime;
        const remaining = Math.max(1000, 5 * 60 * 1000 - elapsed);

        inactivityTimerRef.current = setTimeout(() => {
          triggerInactivityEnd();
        }, remaining);

        // Arka planda veya sekme uykusunda bile kesin yakalamak için periyodik interval
        interval = setInterval(() => {
          checkAndTrigger();
        }, 10000);
      }
    } else {
      if (inactivityTimerRef.current) {
        clearTimeout(inactivityTimerRef.current);
      }
    }

    return () => {
      if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
      if (interval) clearInterval(interval);
    };
  }, [displayedMessages, isTerminatedByAgent, activeTicket?.status, ratingSubmitted, triggerInactivityEnd]);

  // Clear unread indicator when widget opens & lock body scroll on mobile
  useEffect(() => {
    if (isOpen) {
      setHasUnreadMessage(false);
      if (typeof window !== 'undefined') {
        document.body.style.overflow = 'hidden';
      }
    } else {
      if (typeof window !== 'undefined') {
        document.body.style.overflow = '';
      }
    }
    return () => {
      if (typeof window !== 'undefined') {
        document.body.style.overflow = '';
      }
    };
  }, [isOpen]);

  // Sesli Bildirim ve Kırmızı Nokta (Sadece pencere simge durumundayken temsilci mesaj atarsa çalar)
  useEffect(() => {
    if (!displayedMessages || displayedMessages.length === 0) return;

    const adminMsgCount = displayedMessages.filter(
      (m) => m.sender === 'admin' && !m.isRatingCard
    ).length;

    // İlk yüklemede önceki mesajlar için ses çalma
    if (lastAdminMsgCountRef.current === -1) {
      lastAdminMsgCountRef.current = adminMsgCount;
      return;
    }

    // Temsilciden yeni mesaj geldiyse
    if (adminMsgCount > lastAdminMsgCountRef.current) {
      lastAdminMsgCountRef.current = adminMsgCount;

      // SADECE pencere kapalı / simge durumundayken bildirim sesi çal ve kırmızı noktayı yak
      if (!isOpenRef.current) {
        playNotificationChime();
        setHasUnreadMessage(true);
      }
    }
  }, [displayedMessages]);

  // Auto-scroll on messages change or widget open
  useEffect(() => {
    if (isOpen) {
      const t = setTimeout(() => {
        scrollToBottom(true);
      }, 70);
      return () => clearTimeout(t);
    }
  }, [isOpen, displayedMessages.length, isAgentTyping, scrollToBottom]);

  // Connect to Live Human Representative (Assigns dynamic agent at THAT moment!)
  const connectToHumanRepresentative = async (customFirstUserMessage?: string, customImage?: string | null) => {
    if (sending) return;
    setSending(true);
    hasTriggeredInactivityEndRef.current = false;

    // Pick random representative at that exact moment (majority female, some male)
    const pickedAgent = assignedAgentRef.current || assignedAgent || getRandomSupportAgent();
    syncAssignedAgent(pickedAgent);

    try {
      const supabase = createClient();

      const historyToSave: SupportChatMessage[] = [...localMessages].map((m) => ({
        sender: m.sender,
        agent_name: m.agent_name,
        text: m.text,
        image_url: m.image_url || null,
        created_at: m.created_at,
      }));

      // Add system badge that representative joined
      historyToSave.push({
        sender: 'system',
        text: `👩‍💼 Müşteri Temsilcisi ${pickedAgent.name} görüşmeye bağlandı.`,
        created_at: new Date().toISOString(),
      });

      const userMsgText = customFirstUserMessage || '👩‍💼 Canlı Müşteri Temsilcisine bağlanmak istiyorum.';
      historyToSave.push({
        sender: 'user',
        text: userMsgText,
        image_url: customImage || null,
        created_at: new Date().toISOString(),
      });

      const { data, error } = await supabase.rpc('support_create_ticket', {
        p_sender_name: senderName.trim() || 'Ziyaretçi',
        p_sender_contact: senderContact.trim() || 'Canlı Sohbet',
        p_category: lastCategory,
        p_subject: lastSelectedTopic || userMsgText.slice(0, 50),
        p_message: userMsgText,
        p_messages: historyToSave,
      });

      if (error || !data) throw error || new Error('Destek talebi oluşturulamadı.');

      const created = data as SupportTicketRow;
      setActiveTicket(created);
      if (typeof window !== 'undefined') {
        localStorage.setItem(ACTIVE_TICKET_STORAGE_KEY, created.id);
        if (created.access_token) {
          localStorage.setItem(ACTIVE_TICKET_TOKEN_KEY, created.access_token);
        }
      }
      setInputText('');
      setImagePreview(null);
      setTimeout(() => scrollToBottom(true), 60);

      // Realistic typing indicator for 2.5s, then send representative's welcome greeting
      setIsAgentTyping(true);
      setTimeout(async () => {
        try {
          const token = created.access_token || getStoredTicketToken(created);
          const { data: repData } = await supabase.rpc('support_send_agent_auto_reply', {
            p_ticket_id: created.id,
            p_reply: pickedAgent.welcomeGreeting,
            p_agent_name: pickedAgent.name,
            p_access_token: token,
          });
          setIsAgentTyping(false);
          if (repData && (repData as any).id) {
            setActiveTicket(repData as SupportTicketRow);
          } else {
            await fetchActiveTicketById(created.id, token);
          }
          setTimeout(() => scrollToBottom(true), 60);
        } catch {
          setIsAgentTyping(false);
        }
      }, 2500);
    } catch (err: any) {
      alert(err?.message || 'Müşteri temsilcisine bağlanırken hata oluştu.');
    } finally {
      setSending(false);
    }
  };

  // Handle clicking any option bubble inside the chat
  const handleOptionClick = async (optId: string, optLabel: string) => {
    const nowIso = new Date().toISOString();

    if (optId === 'connect_human') {
      await connectToHumanRepresentative();
      return;
    }

    if (optId === 'solved_thanks') {
      setLocalMessages((prev) => [
        ...prev,
        { sender: 'user', text: '✅ Teşekkürler, sorunum çözüldü!', created_at: nowIso },
        {
          sender: 'admin',
          text: 'Rica ederiz, ne demek! İşletmenizin sorunsuz çalışması bizim için en büyük öncelik. Başka bir sorunuz veya desteğe ihtiyacınız olursa bize buradan dilediğiniz zaman yazabilirsiniz! 😊',
          created_at: new Date().toISOString(),
          options: MAIN_AI_CHOICES,
        },
      ]);
      setTimeout(() => scrollToBottom(true), 60);
      return;
    }

    if (optId === 'restart_options') {
      setLocalMessages((prev) => [
        ...prev,
        { sender: 'user', text: '🔄 Başka bir konu seçmek istiyorum', created_at: nowIso },
        {
          sender: 'admin',
          text: 'Tabii ki! Lütfen aşağıdan destek almak istediğiniz konuyu seçin veya sorununuzu kısaca yazın:',
          created_at: new Date().toISOString(),
          options: MAIN_AI_CHOICES,
        },
      ]);
      setTimeout(() => scrollToBottom(true), 60);
      return;
    }

    setLastSelectedTopic(optLabel.replace(/^[^\wğüşıöçĞÜŞİÖÇ]+/, '').trim());
    if (optId === 'menu_complaint') setLastCategory('complaint');
    else if (optId === 'menu_billing') setLastCategory('billing');
    else setLastCategory('support');

    if (SUB_AI_CHOICES[optId]) {
      const sub = SUB_AI_CHOICES[optId];
      setLocalMessages((prev) => [...prev, { sender: 'user', text: optLabel, created_at: nowIso }]);
      setIsAgentTyping(true);
      setTimeout(() => {
        setIsAgentTyping(false);
        setLocalMessages((prev) => [
          ...prev,
          {
            sender: 'admin',
            text: sub.reply,
            created_at: new Date().toISOString(),
            options: sub.options,
          },
        ]);
        setTimeout(() => scrollToBottom(true), 60);
      }, 3000);
      return;
    }

    const answer = AI_DETAILED_ANSWERS[optId] || solveSupportQuery(optLabel).solution;
    if (answer) {
      setLocalMessages((prev) => [...prev, { sender: 'user', text: optLabel, created_at: nowIso }]);
      setIsAgentTyping(true);
      setTimeout(() => {
        setIsAgentTyping(false);
        setLocalMessages((prev) => [
          ...prev,
          {
            sender: 'admin',
            text: answer,
            created_at: new Date().toISOString(),
            showEscalationButtons: true,
          },
        ]);
        setTimeout(() => scrollToBottom(true), 60);
      }, 3500);
    }
  };

  // Handle bottom message submit
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputText.trim();
    if ((!text && !imagePreview) || sending) return;

    setInputText('');
    const currentImg = imagePreview;
    setImagePreview(null);

    // 1. If already connected to Live Ticket (activeTicket exists), send live message to DB
    if (activeTicket) {
      setSending(true);
      try {
        const supabase = createClient();
        const ticketToken = getStoredTicketToken(activeTicket);
        const { data, error } = await supabase.rpc('support_send_user_msg', {
          p_ticket_id: activeTicket.id,
          p_message: text || '📷 [Fotoğraf Gönderildi]',
          p_image_url: currentImg || '',
          p_access_token: ticketToken,
        });

        if (error) throw error;

        let currentTicket = activeTicket;
        if (data && (data as any).id) {
          currentTicket = data as SupportTicketRow;
          setActiveTicket(currentTicket);
        } else {
          await fetchActiveTicketById(activeTicket.id, ticketToken);
        }

        setTimeout(() => scrollToBottom(true), 50);

        // If admin has taken over or ticket is closed, don't auto-reply
        if (currentTicket.is_taken_over || currentTicket.status === 'closed') {
          return;
        }

        // Biletteki mevcut temsilciyi (ör. Zeynep) koru — asla başka temsilciye (Esma) atlama
        const ticketAgent = extractAgentFromTicket(currentTicket);
        const agent = ticketAgent || assignedAgentRef.current || assignedAgent || SUPPORT_AGENTS[0];
        if (agent && assignedAgentRef.current?.id !== agent.id) {
          syncAssignedAgent(agent);
        }
        const sentIso = new Date().toISOString();

        // 1. Aşama: Mesaj gönderildi (tek tik ✓). Temsilci hemen görmüyor, 2.8 saniye bekle
        if (readTimerRef.current) clearTimeout(readTimerRef.current);
        if (typingTimerRef.current) clearTimeout(typingTimerRef.current);

        readTimerRef.current = setTimeout(() => {
          // 2. Aşama: Temsilci bildirimi gördü ve açtı (çift tik ✓✓ Okundu)!
          setReadMessageTimestamps((prev) => [...prev, sentIso]);

          // 3. Aşama: 2.6 saniye mesajı dikkatle okuma ve düşünme payı (+1.1s)
          typingTimerRef.current = setTimeout(() => {
            setIsAgentTyping(true);
            setTimeout(() => scrollToBottom(true), 50);

            // 4. Aşama: İnsan hızında gerçekçi klavye yazma süresi (8.2 saniye - +1.7s)
            setTimeout(async () => {
              try {
                const { data: freshTicket } = await supabase.rpc('support_get_ticket', {
                  p_ticket_id: currentTicket.id,
                  p_access_token: ticketToken,
                });

                if ((freshTicket as any)?.is_taken_over || (freshTicket as any)?.status === 'closed') {
                  setIsAgentTyping(false);
                  if (freshTicket) setActiveTicket(freshTicket as SupportTicketRow);
                  return;
                }

                let replyText = '';
                let aiShouldTerminate = false;
                try {
                  const aiRes = await fetch('/api/support/ai-reply', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      message: text || 'fotoğraf',
                      agentName: agent.name,
                      history: displayedMessages.slice(-6),
                    }),
                  });
                  if (aiRes.ok) {
                    const aiData = await aiRes.json();
                    if (aiData.reply) {
                      replyText = aiData.reply;
                    }
                    if (aiData.shouldTerminate) {
                      aiShouldTerminate = true;
                    }
                  }
                } catch {
                  // Fallback
                }

                if (!replyText) {
                  replyText = formatConversationalAgentReply(agent, text || 'fotoğraf').reply;
                }

                const lowerRep = replyText.toLowerCase();
                const isTerminated =
                  aiShouldTerminate ||
                  lowerRep.includes('sonlandırılmıştır') ||
                  lowerRep.includes('sonlandırıyorum') ||
                  lowerRep.includes('oturum sonlandırıldı') ||
                  lowerRep.includes('görüşmeyi ben sonlandırıyorum') ||
                  lowerRep.includes('görüşmeyi sonlandırıyorum') ||
                  lowerRep.includes('görüşmeyi kapatıyorum') ||
                  lowerRep.includes('hizmet vermemiz mümkün değildir');

                if (isTerminated) {
                  await supabase.rpc('support_send_agent_auto_reply', {
                    p_ticket_id: currentTicket.id,
                    p_reply: replyText,
                    p_agent_name: agent.name,
                    p_access_token: ticketToken,
                  });

                  const badgeMsg: SupportChatMessage = {
                    sender: 'system',
                    text: '🛑 Görüşme temsilci tarafından sonlandırılmıştır.',
                    created_at: new Date(Date.now() + 500).toISOString(),
                  };

                  await supabase.rpc('support_close_own_ticket', {
                    p_ticket_id: currentTicket.id,
                    p_access_token: ticketToken,
                    p_badge_message: badgeMsg,
                  });

                  setIsAgentTyping(false);
                  setIsTerminatedByAgent(true);
                  await fetchActiveTicketById(currentTicket.id, ticketToken);
                  setTimeout(() => scrollToBottom(true), 60);
                  return;
                }

                const { data: updatedTicket, error: repError } = await supabase.rpc(
                  'support_send_agent_auto_reply',
                  {
                    p_ticket_id: currentTicket.id,
                    p_reply: replyText,
                    p_agent_name: agent.name,
                    p_access_token: ticketToken,
                  }
                );

                setIsAgentTyping(false);

                if (!repError && updatedTicket && (updatedTicket as any).id) {
                  setActiveTicket(updatedTicket as SupportTicketRow);
                } else {
                  await fetchActiveTicketById(currentTicket.id, ticketToken);
                }

                setTimeout(() => scrollToBottom(true), 60);
              } catch (replyErr) {
                console.error('Agent reply error:', replyErr);
                setIsAgentTyping(false);
              }
            resetInactivityTimer();
            }, 8200);
          }, 2600);
        }, 2800);
      } catch (err: any) {
        alert(err?.message || 'Mesaj gönderilemedi.');
      } finally {
        setSending(false);
      }
      return;
    }

    // 2. If user attached a photo in initial stage, immediately escalate to Live Ticket
    if (currentImg) {
      await connectToHumanRepresentative(text || '📷 [Ekran Görüntüsü Gönderildi]', currentImg);
      return;
    }

    // 3. If user explicitly asks to connect in text
    const lower = text.toLowerCase();
    if (
      lower.includes('temsilci') ||
      lower.includes('insan') ||
      lower.includes('admin') ||
      lower.includes('yetkili') ||
      lower.includes('bagla') ||
      lower.includes('baglan') ||
      lower.includes('bağla') ||
      lower.includes('bağlan')
    ) {
      await connectToHumanRepresentative(text);
      return;
    }

    // 4. Initial stage message (before representative is connected)
    const nowIso = new Date().toISOString();
    setLastSelectedTopic(text.slice(0, 50));
    setLocalMessages((prev) => [...prev, { sender: 'user', text, created_at: nowIso }]);
    setTimeout(() => scrollToBottom(true), 50);

    // İnsan hızında kademeli okuma ve yazma:
    // 2.8s okuma payı -> okundu -> 1.5s sonra yazıyor başlar -> 5.5s yazma süresi
    if (readTimerRef.current) clearTimeout(readTimerRef.current);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);

    readTimerRef.current = setTimeout(() => {
      setReadMessageTimestamps((prev) => [...prev, nowIso]);

      typingTimerRef.current = setTimeout(() => {
        setIsAgentTyping(true);
        setTimeout(() => scrollToBottom(true), 50);

        setTimeout(async () => {
          let replyText = '';
          let quickActions: Array<{ id: string; label: string; url?: string }> = [];
          let aiLocalShouldTerminate = false;

          try {
            const aiRes = await fetch('/api/support/ai-reply', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                message: text,
                agentName: 'Müşteri Temsilcisi',
                history: localMessages.slice(-6),
              }),
            });
            if (aiRes.ok) {
              const aiData = await aiRes.json();
              if (aiData.reply) {
                replyText = aiData.reply;
                quickActions = aiData.quickActions || [];
              }
              if (aiData.shouldTerminate) {
                aiLocalShouldTerminate = true;
              }
            }
          } catch {
            // Fallback
          }

          if (!replyText) {
            const resolution = solveSupportQuery(text);
            replyText = resolution.solution;
            quickActions = resolution.quickActions || [];
          }

          const lowerLocalRep = replyText.toLowerCase();
          const isLocalTerminated =
            aiLocalShouldTerminate ||
            lowerLocalRep.includes('sonlandırılmıştır') ||
            lowerLocalRep.includes('sonlandırıyorum') ||
            lowerLocalRep.includes('oturum sonlandırıldı') ||
            lowerLocalRep.includes('görüşmeyi ben sonlandırıyorum') ||
            lowerLocalRep.includes('görüşmeyi sonlandırıyorum') ||
            lowerLocalRep.includes('görüşmeyi kapatıyorum') ||
            lowerLocalRep.includes('hizmet vermemiz mümkün değildir');

          if (isLocalTerminated) {
            setIsAgentTyping(false);
            setIsTerminatedByAgent(true);
            setLocalMessages((prev) => [
              ...prev,
              {
                sender: 'admin',
                agent_name: currentAgentName,
                text: replyText,
                created_at: new Date().toISOString(),
              },
              {
                sender: 'system',
                text: '🛑 Görüşme temsilci tarafından sonlandırılmıştır.',
                created_at: new Date(Date.now() + 500).toISOString(),
              },
              {
                sender: 'system',
                text: 'Destek Değerlendirmesi',
                created_at: new Date(Date.now() + 600).toISOString(),
                isRatingCard: true,
              },
            ]);
            setTimeout(() => scrollToBottom(true), 60);
            return;
          }

          setIsAgentTyping(false);
          setLocalMessages((prev) => [
            ...prev,
            {
              sender: 'admin',
              text: replyText,
              created_at: new Date().toISOString(),
              options:
                quickActions && quickActions.length > 0
                  ? quickActions
                  : MAIN_AI_CHOICES,
              showEscalationButtons: true,
            },
          ]);
          setTimeout(() => scrollToBottom(true), 60);
        resetInactivityTimer();
        }, 7500);
      }, 2500);
    }, 2800);
  };

  const handleSelectImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setImagePreview(dataUrl);
    } catch {
      alert('Fotoğraf yüklenirken bir hata oluştu.');
    }
    e.target.value = '';
  };

  // Reset conversation completely
  const handleStartNewConversation = () => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(ACTIVE_TICKET_STORAGE_KEY);
      localStorage.removeItem(ACTIVE_TICKET_TOKEN_KEY);
      localStorage.removeItem(ASSIGNED_AGENT_KEY);
    }
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
    }
    if (readTimerRef.current) {
      clearTimeout(readTimerRef.current);
    }
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
    }
    setHasUnreadMessage(false);
    setRatingSubmitted(false);
    setShowRatingModal(false);
    hasTriggeredInactivityEndRef.current = false;
    setIsTerminatedByAgent(false);
    setSelectedRating(5);
    setSelectedTags([]);
    setRatingNote('');
    setIsAgentTyping(false);
    setReadMessageTimestamps([]);
    setActiveTicket(null);
    syncAssignedAgent(null);
    setInputText('');
    setImagePreview(null);
    setLocalMessages([getInitialBotMessage()]);
  };

  // User closed widget: Sadece pencereyi küçült/kapat, görüşmeyi ASLA sonlandırma.
  // Kullanıcı 'Bitir' demeden veya 'Yeni' butonuna basmadan görüşme ve mesaj geçmişi korunur.
  const handleCloseWidget = () => {
    if (ratingSubmitted) {
      handleStartNewConversation();
    }
    setIsOpen(false);
  };

  if (isMerchantBookingPage) {
    return null;
  }

  // Determine current active agent name for typing indicator & header
  const currentAgentName = assignedAgent?.name || 'Müşteri Temsilcisi';

  return (
    <>
      {/* Global Top Announcement Banner (Hidden when chat is open) */}
      {announcementActive && announcementText && !bannerDismissed && !isOpen && (
        <div className="bg-gradient-to-r from-slate-950 via-brand-900 to-indigo-950 text-white border-b border-indigo-500/30 py-2 px-3 text-xs font-semibold relative z-[60] shadow-md overflow-hidden flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 font-black text-[10px] tracking-wide shrink-0 shadow-xs uppercase">
            <span className="w-2 h-2 rounded-full bg-rose-600 animate-ping inline-block" />
            🔥 FIRSAT
          </div>

          <div
            className="flex-1 overflow-hidden relative cursor-pointer select-none"
            onClick={() => setIsOpen(true)}
            title="Detaylar ve fırsattan yararlanmak için tıklayın"
          >
            <div className="animate-marquee inline-flex items-center gap-16 font-bold tracking-wide text-[11px] sm:text-xs text-white/95">
              <span>{announcementText}</span>
              <span className="text-amber-300 font-extrabold">🎁 Randevory Canlı Destek Masası 7/24 Aktif!</span>
              <span>{announcementText}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setBannerDismissed(true)}
            className="text-white/70 hover:text-white p-1 rounded-lg hover:bg-white/10 shrink-0 transition-colors"
            title="Duyuruyu Kapat"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Fullscreen Image Lightbox Modal */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh] flex flex-col items-center">
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -top-10 right-0 text-white hover:text-slate-300 p-2 rounded-full bg-white/10 hover:bg-white/20 transition-all"
            >
              <X className="w-6 h-6" />
            </button>
            <img
              src={lightboxImage}
              alt="Ekran Görüntüsü"
              className="max-w-full max-h-[85vh] rounded-2xl shadow-2xl border border-white/20 object-contain"
            />
          </div>
        </div>
      )}

      {/* Floating Support Trigger Button (When Closed) */}
      {!isOpen && (
        <div
          className={`fixed z-50 flex flex-col items-end right-3 sm:right-5 ${
            inDashboard ? 'bottom-20 md:bottom-5' : 'bottom-4 sm:bottom-5'
          } ${inMessages || mobileWidgetDismissed ? 'hidden md:flex' : ''}`}
        >
          <div className="relative group">
            <button
              type="button"
              onClick={() => {
                setIsOpen(true);
                setHasUnreadMessage(false);
              }}
              aria-label="Canlı Destek"
              className="flex items-center gap-2.5 p-2.5 sm:pl-4 sm:pr-5 sm:py-3 rounded-full bg-slate-900 hover:bg-brand-600 text-white shadow-2xl shadow-slate-900/40 border border-slate-700/80 transition-all hover:scale-105 relative"
            >
              {/* Modern subtle notification dot */}
              {hasUnreadMessage && (
                <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5 z-10" title="Yeni mesajınız var">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-80" />
                  <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-rose-500 border-2 border-slate-950" />
                </span>
              )}

              <div className="relative flex items-center justify-center w-9 h-9 sm:w-8 sm:h-8 rounded-full bg-brand-600 group-hover:bg-white group-hover:text-brand-600 transition-colors">
                <Headset className="w-4 h-4 text-white group-hover:text-brand-600" />
                <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-slate-900" />
              </div>
              <div className="text-left hidden sm:block">
                <div className="text-[10px] font-bold uppercase tracking-wider text-brand-300 group-hover:text-white/90 leading-none">
                  {hasUnreadMessage ? 'Temsilci Yanıtladı' : 'Canlı Destek Masası'}
                </div>
                <div className={`text-xs font-extrabold leading-tight mt-0.5 ${hasUnreadMessage ? 'text-amber-300 animate-pulse' : ''}`}>
                  {hasUnreadMessage
                    ? 'Yeni Mesajınız Var!'
                    : assignedAgent
                    ? `${assignedAgent.name} • Çevrimiçi`
                    : 'Canlı Destek / Bildir'}
                </div>
              </div>
            </button>
            {inDashboard && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMobileWidgetDismissed(true);
                }}
                title="Destek butonunu gizle"
                className="md:hidden absolute -top-1 -left-1 w-5 h-5 rounded-full bg-slate-800 text-slate-300 border border-slate-600 flex items-center justify-center text-[10px] font-bold shadow-md hover:text-white"
              >
                ✕
              </button>
            )}
          </div>
        </div>
      )}

      {/* Unified Single Support Chat Window - Fullscreen on Mobile, Floating on Desktop */}
      {isOpen && (
        <div className="fixed inset-0 z-[99999] w-full h-[100dvh] bg-white flex flex-col sm:inset-auto sm:right-5 sm:bottom-5 sm:w-[425px] sm:h-auto sm:max-h-[min(650px,calc(100dvh-2rem))] sm:rounded-2xl shadow-2xl border-0 sm:border border-slate-200 overflow-hidden animate-in fade-in slide-in-from-bottom-4">
            {/* Header: Clean, Compact Modern Layout */}
            <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-brand-950 text-white px-3.5 py-3 sm:px-4 flex items-center justify-between shrink-0 border-b border-white/10 pt-[max(0.75rem,env(safe-area-inset-top))]">
              <div className="flex items-center gap-2.5 min-w-0">
                {assignedAgent ? (
                  <div
                    className={`w-8 h-8 rounded-lg bg-gradient-to-tr ${assignedAgent.avatarColor} flex items-center justify-center shrink-0 shadow-xs relative text-white font-extrabold text-xs ring-1 ring-white/20`}
                  >
                    {assignedAgent.avatarLetter}
                    <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-400 ring-1 ring-slate-900" />
                  </div>
                ) : (
                  <div className="w-8 h-8 rounded-lg bg-brand-600 flex items-center justify-center shrink-0 shadow-xs relative ring-1 ring-white/20">
                    <Headset className="w-4 h-4 text-white" />
                    <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-400 ring-1 ring-slate-900" />
                  </div>
                )}

                <div className="min-w-0">
                  <h3 className="font-bold text-xs tracking-tight text-white truncate flex items-center gap-1.5">
                    {assignedAgent ? `${assignedAgent.name} • Temsilci` : 'RANDEVORY Destek'}
                  </h3>
                  <p className="text-[10px] text-emerald-400 font-medium truncate flex items-center gap-1 leading-none mt-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block animate-pulse shrink-0" />
                    Çevrimiçi • 7/24 Aktif
                  </p>
                </div>
              </div>

              {/* Header Actions: Modern, Perfectly Aligned Controls */}
              <div className="flex items-center gap-1 shrink-0">
                {(!isTerminatedByAgent && activeTicket?.status !== 'closed' && (assignedAgent || activeTicket)) && (
                  <button
                    type="button"
                    onClick={handleCustomerEndConversation}
                    title="Görüşmeyi Sonlandır ve Puanla"
                    className="text-[10px] font-bold px-2 py-1 rounded-md bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/30 transition-all flex items-center gap-1 shadow-2xs"
                  >
                    Bitir
                  </button>
                )}
                {(isTerminatedByAgent || activeTicket?.status === 'closed' || ratingSubmitted) && (
                  <button
                    type="button"
                    onClick={handleStartNewConversation}
                    title="Yeni Konu Başlat"
                    className="text-[10px] font-semibold px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white/90 hover:text-white transition-all flex items-center gap-1"
                  >
                    <PlusCircle className="w-3 h-3" />
                    <span className="hidden xs:inline">Yeni</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCloseWidget}
                  title="Sohbeti Kapat"
                  className="text-slate-400 hover:text-white p-1 rounded-md hover:bg-white/10 transition-colors ml-0.5"
                >
                  <X className="w-5 h-5 sm:w-4 sm:h-4" />
                </button>
              </div>
            </div>

            {/* Chat Area */}
            <div className="flex flex-col flex-1 sm:h-[min(480px,calc(100dvh-8rem))] overflow-hidden">
              <div
                ref={chatContainerRef}
                className="flex-1 p-3.5 sm:p-4 overflow-y-auto space-y-3 bg-slate-50 pt-3"
              >
                {/* Status Bar: Compact Modern Single Row */}
                <div className="px-3 py-1.5 rounded-xl bg-white border border-slate-200/80 text-[11px] text-slate-600 flex items-center justify-between shadow-2xs">
                  <span className="truncate max-w-[160px] font-medium text-slate-600">
                    Sohbet: <strong className="text-slate-800">{activeTicket?.sender_name || senderName}</strong>
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/60 flex items-center gap-1 shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block"></span>
                    {assignedAgent ? `${assignedAgent.name} • Canlı` : 'Destek Masası'}
                  </span>
                </div>

                {/* KVKK & Güvenlik Bilgilendirme Rozeti */}
                <div className="flex justify-center -mt-1 mb-1">
                  <span className="text-[9px] text-slate-400 bg-slate-100/80 px-2.5 py-0.5 rounded-full flex items-center gap-1 border border-slate-200/60">
                    <ShieldCheck className="w-2.5 h-2.5 text-slate-400" />
                    Görüşmeler kalite ve KVKK standartları uyarınca kayıt altındadır.
                  </span>
                </div>

                {/* All Chat Bubbles */}
                {displayedMessages.map((msg, idx) => {
                  if (msg.sender === 'system') {
                    return (
                      <div key={idx} className="flex justify-center my-2">
                        <span className="px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700 shadow-2xs flex items-center gap-1.5 animate-in fade-in">
                          {msg.text}
                        </span>
                      </div>
                    );
                  }

                  const isUser = msg.sender === 'user';
                  const repName = msg.agent_name || (assignedAgent ? assignedAgent.name : 'Destek Masası');

                  // Okundu / Gönderildi durumu:
                  // Kullanıcı mesajından sonra gelen bir yanıt varsa VEYA okuma zamanı dolmuşsa "Okundu"
                  const hasReplyAfter = displayedMessages.slice(idx + 1).some((m) => m.sender !== 'user');
                  const isTimestampRead = msg.created_at ? readMessageTimestamps.includes(msg.created_at) : false;
                  const isRead = hasReplyAfter || isTimestampRead;

                  return (
                    <div
                      key={idx}
                      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xs ${
                          isUser
                            ? 'bg-brand-600 text-white rounded-tr-xs'
                            : 'bg-white border border-slate-200 text-slate-900 rounded-tl-xs'
                        }`}
                      >
                        {!isUser && (
                          <div className="font-extrabold text-[11px] text-slate-800 flex items-center gap-1.5 mb-1">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
                            <span>{repName} • Müşteri Temsilcisi</span>
                          </div>
                        )}

                        {msg.image_url && (
                          <div className="mb-2">
                            <img
                              src={msg.image_url}
                              alt="Gönderilen Görsel"
                              onClick={() => setLightboxImage(msg.image_url || null)}
                              className="rounded-xl max-h-48 w-auto object-cover border border-slate-200 cursor-zoom-in hover:opacity-95 transition-opacity"
                            />
                          </div>
                        )}

                        <p className="whitespace-pre-wrap">{msg.text}</p>

                        {/* Options buttons in initial state */}
                        {!activeTicket && msg.options && msg.options.length > 0 && (
                          <div className="mt-3 space-y-1.5">
                            {msg.options.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={sending}
                                onClick={() => handleOptionClick(opt.id, opt.label)}
                                className={`w-full text-left px-3 py-2 rounded-xl border text-[11px] flex items-center justify-between transition-all ${
                                  opt.id === 'connect_human'
                                    ? 'bg-slate-900 hover:bg-slate-800 text-white font-bold border-slate-800 shadow-xs mt-2'
                                    : 'bg-slate-50 hover:bg-brand-50 border-slate-200 hover:border-brand-300 text-slate-800 hover:text-brand-700 font-semibold'
                                }`}
                              >
                                <span>{opt.label}</span>
                                <ChevronRight
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    opt.id === 'connect_human' ? 'text-emerald-400' : 'text-slate-400'
                                  }`}
                                />
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Quick feedback buttons */}
                        {!activeTicket && msg.showEscalationButtons && (
                          <div className="mt-3 pt-2.5 border-t border-slate-100 space-y-1.5">
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleOptionClick('solved_thanks', 'Çözüldü')}
                                className="px-2.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-[11px] flex items-center justify-center gap-1"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                Sorunum Çözüldü
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOptionClick('restart_options', 'Diğer Şıklar')}
                                className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] flex items-center justify-center gap-1"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Diğer Konular
                              </button>
                            </div>
                            <button
                              type="button"
                              disabled={sending}
                              onClick={() => connectToHumanRepresentative()}
                              className="w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 shadow-xs"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              👩‍💼 Canlı Müşteri Temsilcisine Bağlan
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Timestamp & Read/Sent Status Tick Bar */}
                      <div className="flex items-center gap-1 text-[10px] text-slate-400 mt-1 px-1">
                        <span>
                          {msg.created_at
                            ? new Date(msg.created_at).toLocaleTimeString('tr-TR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                        </span>

                        {isUser && (
                          <span className="flex items-center gap-0.5 ml-1">
                            {isRead ? (
                              <span className="inline-flex items-center gap-0.5 text-emerald-600 font-semibold" title="Temsilci Tarafından Okundu">
                                <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
                                <span className="text-[9px]">Okundu</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 text-slate-400" title="Mesaj İletildi">
                                <Check className="w-3.5 h-3.5 text-slate-400" />
                                <span className="text-[9px]">Gönderildi</span>
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Clean text-only typing animation without background */}
                {isAgentTyping && (
                  <div className="flex items-center gap-1.5 px-2 py-1 text-xs text-slate-500 font-medium italic animate-in fade-in">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0 inline-block"></span>
                    <span>{currentAgentName} yazıyor</span>
                    <span className="flex items-center gap-0.5 mt-0.5">
                      <span className="w-1 h-1 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.3s]" />
                      <span className="w-1 h-1 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.15s]" />
                      <span className="w-1 h-1 rounded-full bg-slate-400 animate-bounce" />
                    </span>
                  </div>
                )}

                <div ref={chatEndRef} />
              </div>

              {/* Image Preview Bar before sending */}
              {imagePreview && (
                <div className="px-3 py-2 bg-slate-100 border-t border-slate-200 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <img
                      src={imagePreview}
                      alt="Önizleme"
                      className="w-10 h-10 rounded-lg object-cover border border-slate-300"
                    />
                    <span className="text-[11px] font-semibold text-slate-700">
                      📷 Fotoğraf eklendi (Göndermeye hazır)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setImagePreview(null)}
                    className="text-rose-600 hover:text-rose-700 p-1 text-xs font-bold"
                  >
                    Kaldır
                  </button>
                </div>
              )}

              {/* Bottom Message Bar: Sleek Modern Closed State */}
              {activeTicket?.status === 'closed' || isTerminatedByAgent ? (
                <div className="p-3 bg-slate-50 border-t border-slate-200 text-center space-y-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                  <div className="text-xs font-bold text-slate-700 flex items-center justify-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-slate-400"></span>
                    Bu destek görüşmesi sonlandırılmıştır.
                  </div>
                  <div className="flex gap-2">
                    {!ratingSubmitted && (
                      <button
                        type="button"
                        onClick={() => setShowRatingModal(true)}
                        className="flex-1 py-2.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold text-xs transition-colors flex items-center justify-center gap-1.5 shadow-2xs"
                      >
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                        Görüşmeyi Puanla
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleStartNewConversation}
                      className={`${!ratingSubmitted ? 'flex-1' : 'w-full'} py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs shadow-xs transition-all`}
                    >
                      Yeni Sohbet Başlat
                    </button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={handleSendMessage}
                  className="p-2.5 sm:p-3 bg-white border-t border-slate-200 flex items-center gap-2 pb-[max(0.625rem,env(safe-area-inset-bottom))]"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleSelectImage}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Fotoğraf / Ekran Görüntüsü Gönder"
                    className="w-10 h-10 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 shrink-0 flex items-center justify-center transition-colors"
                  >
                    <ImagePlus className="w-4 h-4 text-brand-600" />
                  </button>
                  <input
                    type="text"
                    placeholder={
                      assignedAgent
                        ? `${assignedAgent.name}'e mesajınızı yazın...`
                        : 'Destek ekibine mesajınızı yazın...'
                    }
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    className="flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                  <button
                    type="submit"
                    disabled={sending || (!inputText.trim() && !imagePreview)}
                    className="h-10 w-10 sm:w-auto sm:px-4 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 transition-all shadow-xs"
                    title="Gönder"
                  >
                    <Send className="w-4 h-4" />
                    <span className="hidden sm:inline">Gönder</span>
                  </button>
                </form>
              )}
            </div>

            {/* Dedicated Rating Modal / Window (Ayrı Değerlendirme Penceresi) */}
            {showRatingModal && (
              <div className="absolute inset-0 z-30 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in">
                <div className="bg-white rounded-2xl w-full max-w-sm p-5 shadow-2xl border border-slate-100 text-center space-y-3 animate-in zoom-in-95">
                  <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-500 border border-amber-100 flex items-center justify-center mx-auto text-xl shadow-xs">
                    ⭐
                  </div>

                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900">
                      {assignedAgent ? `${assignedAgent.name} • Hizmet Değerlendirmesi` : 'Destek Puanlaması'}
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      Görüşme deneyiminizi yıldızlarla değerlendirin
                    </p>
                  </div>

                  {/* Interactive Stars */}
                  <div className="flex items-center justify-center gap-1.5 py-1">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setSelectedRating(star)}
                        onMouseEnter={() => setHoverRating(star)}
                        onMouseLeave={() => setHoverRating(0)}
                        className="p-1 transition-transform hover:scale-125 focus:outline-none"
                        aria-label={`${star} Yıldız`}
                      >
                        <Star
                          className={`w-7 h-7 transition-colors ${
                            star <= (hoverRating || selectedRating)
                              ? 'fill-amber-400 text-amber-400 drop-shadow-xs'
                              : 'text-slate-200'
                          }`}
                        />
                      </button>
                    ))}
                  </div>

                  {/* Quick Tags */}
                  <div className="flex flex-wrap gap-1.5 justify-center">
                    {['Hızlı Çözüm ⚡', 'Kibar & İlgili ✨', 'Sorunum Çözüldü ✅', 'Geliştirilmeli 💬'].map(
                      (tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => {
                            setSelectedTags((prev) =>
                              prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
                            );
                          }}
                          className={`text-[10px] px-2.5 py-1 rounded-full border transition-all ${
                            selectedTags.includes(tag)
                              ? 'bg-amber-500 text-white border-amber-600 font-bold shadow-xs'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {tag}
                        </button>
                      )
                    )}
                  </div>

                  {/* Optional note */}
                  <input
                    type="text"
                    placeholder="Görüşünüzü paylaşın (İsteğe bağlı)..."
                    value={ratingNote}
                    onChange={(e) => setRatingNote(e.target.value)}
                    className="w-full text-xs px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowRatingModal(false)}
                      className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-semibold text-xs hover:bg-slate-50 transition-colors"
                    >
                      Şimdi Değil
                    </button>
                    <button
                      type="button"
                      disabled={selectedRating === 0}
                      onClick={async () => {
                        await handleSendRating();
                      }}
                      className="flex-1 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold text-xs shadow-xs transition-colors"
                    >
                      Değerlendirmeyi Gönder
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
    </>
  );
}
