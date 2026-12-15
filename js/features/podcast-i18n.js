// js/features/podcast-i18n.js • Übersetzungen für Punkt 44 (Audio-Only / Podcast-Raum) in allen 10 Sprachen
import { translations } from '../i18n.js';

export const podcastTranslations = {
  de: {
    liveFilterPodcast: '🎙️ Podcast',
    podcastHostRole: 'Host',
    podcastSpeakerRole: 'Sprecher:in',
    podcastRequestsTitle: 'Wortmeldungen',
    podcastInviteStageBtn: 'Auf Bühne',
    podcastMicOff: 'Mein Mikro aus',
    podcastMicOn: 'Mein Mikro an',
    podcastLeaveStageBtn: 'Bühne verlassen',
    podcastHandRaiseBtn: 'Hand heben & mitsprechen',
    podcastHandLowerBtn: 'Wortmeldung zurückziehen',
    podcastAudioOnlyBadge: 'AUDIO-PODCAST • NUR TON',
    podcastLoginRequired: 'Bitte logge dich ein, um dich im Podcast-Raum zu melden.',
    podcastOfflineErr: 'Offline – Wortmeldung erfordert eine Internetverbindung.',
    podcastMicBlocked: 'Mikrofon-Zugriff wurde blockiert. Bitte erlaube das Mikrofon, um auf der Bühne zu sprechen.'
  },
  en: {
    liveFilterPodcast: '🎙️ Podcast',
    podcastHostRole: 'Host',
    podcastSpeakerRole: 'Speaker',
    podcastRequestsTitle: 'Hand Raises',
    podcastInviteStageBtn: 'Invite to Stage',
    podcastMicOff: 'Mic Off',
    podcastMicOn: 'Mic On',
    podcastLeaveStageBtn: 'Leave Stage',
    podcastHandRaiseBtn: 'Raise Hand & Speak',
    podcastHandLowerBtn: 'Lower Hand',
    podcastAudioOnlyBadge: 'AUDIO PODCAST • AUDIO ONLY',
    podcastLoginRequired: 'Please log in to raise your hand in the podcast room.',
    podcastOfflineErr: 'Offline – raising your hand requires an internet connection.',
    podcastMicBlocked: 'Microphone access was blocked. Please allow microphone access to speak on stage.'
  },
  it: {
    liveFilterPodcast: '🎙️ Podcast',
    podcastHostRole: 'Host',
    podcastSpeakerRole: 'Speaker',
    podcastRequestsTitle: 'Richieste di parola',
    podcastInviteStageBtn: 'Sul palco',
    podcastMicOff: 'Microfono spento',
    podcastMicOn: 'Microfono acceso',
    podcastLeaveStageBtn: 'Lascia il palco',
    podcastHandRaiseBtn: 'Alza la mano e parla',
    podcastHandLowerBtn: 'Abbassa la mano',
    podcastAudioOnlyBadge: 'PODCAST AUDIO • SOLO AUDIO',
    podcastLoginRequired: 'Accedi per alzare la mano nella stanza podcast.',
    podcastOfflineErr: 'Offline – è necessaria una connessione internet.',
    podcastMicBlocked: 'Accesso al microfono bloccato. Consenti il microfono per parlare sul palco.'
  },
  bks: {
    liveFilterPodcast: '🎙️ Podcast',
    podcastHostRole: 'Domaćin',
    podcastSpeakerRole: 'Govornik',
    podcastRequestsTitle: 'Prijave za riječ',
    podcastInviteStageBtn: 'Na binu',
    podcastMicOff: 'Mikrofon isključen',
    podcastMicOn: 'Mikrofon uključen',
    podcastLeaveStageBtn: 'Napusti binu',
    podcastHandRaiseBtn: 'Podigni ruku i pričaj',
    podcastHandLowerBtn: 'Spusti ruku',
    podcastAudioOnlyBadge: 'AUDIO PODCAST • SAMO ZVUK',
    podcastLoginRequired: 'Prijavi se da podigneš ruku u podcast sobi.',
    podcastOfflineErr: 'Offline – prijava zahtijeva internet vezu.',
    podcastMicBlocked: 'Pristup mikrofonu je blokiran. Dozvoli mikrofon da govoriš na bini.'
  },
  tr: {
    liveFilterPodcast: '🎙️ Podcast',
    podcastHostRole: 'Yayıncı',
    podcastSpeakerRole: 'Konuşmacı',
    podcastRequestsTitle: 'Söz İsteyenler',
    podcastInviteStageBtn: 'Sahneye Al',
    podcastMicOff: 'Mikrofon Kapalı',
    podcastMicOn: 'Mikrofon Açık',
    podcastLeaveStageBtn: 'Sahneden İn',
    podcastHandRaiseBtn: 'El Kaldır & Konuş',
    podcastHandLowerBtn: 'El İndir',
    podcastAudioOnlyBadge: 'SESLİ PODCAST • SADECE SES',
    podcastLoginRequired: 'Podcast odasında söz istemek için lütfen giriş yap.',
    podcastOfflineErr: 'Çevrimdışı – söz istemek için internet bağlantısı gerekir.',
    podcastMicBlocked: 'Mikrofon erişimi engellendi. Sahnede konuşmak için mikrofona izin ver.'
  },
  es: {
    liveFilterPodcast: '🎙️ Podcast',
    podcastHostRole: 'Anfitrión',
    podcastSpeakerRole: 'Ponente',
    podcastRequestsTitle: 'Solicitudes de palabra',
    podcastInviteStageBtn: 'Subir al escenario',
    podcastMicOff: 'Micrófono apagado',
    podcastMicOn: 'Micrófono encendido',
    podcastLeaveStageBtn: 'Bajar del escenario',
    podcastHandRaiseBtn: 'Levantar la mano y hablar',
    podcastHandLowerBtn: 'Bajar la mano',
    podcastAudioOnlyBadge: 'PODCAST DE AUDIO • SOLO AUDIO',
    podcastLoginRequired: 'Inicia sesión para levantar la mano en la sala de podcast.',
    podcastOfflineErr: 'Sin conexión – esta acción requiere internet.',
    podcastMicBlocked: 'Acceso al micrófono bloqueado. Permite el micrófono para hablar en el escenario.'
  },
  fr: {
    liveFilterPodcast: '🎙️ Podcast',
    podcastHostRole: 'Hôte',
    podcastSpeakerRole: 'Intervenant',
    podcastRequestsTitle: 'Demandes de parole',
    podcastInviteStageBtn: 'Monter sur scène',
    podcastMicOff: 'Micro coupé',
    podcastMicOn: 'Micro activé',
    podcastLeaveStageBtn: 'Quitter la scène',
    podcastHandRaiseBtn: 'Lever la main et parler',
    podcastHandLowerBtn: 'Baisser la main',
    podcastAudioOnlyBadge: 'PODCAST AUDIO • AUDIO SEULEMENT',
    podcastLoginRequired: 'Connectez-vous pour lever la main dans le salon podcast.',
    podcastOfflineErr: 'Hors ligne – cette action nécessite une connexion internet.',
    podcastMicBlocked: 'Accès au micro bloqué. Autorisez le micro pour parler sur scène.'
  },
  pl: {
    liveFilterPodcast: '🎙️ Podcast',
    podcastHostRole: 'Gospodarz',
    podcastSpeakerRole: 'Mówca',
    podcastRequestsTitle: 'Zgłoszenia do głosu',
    podcastInviteStageBtn: 'Na scenę',
    podcastMicOff: 'Mikrofon wyciszony',
    podcastMicOn: 'Mikrofon włączony',
    podcastLeaveStageBtn: 'Opuść scenę',
    podcastHandRaiseBtn: 'Podnieś rękę i mów',
    podcastHandLowerBtn: 'Opuść rękę',
    podcastAudioOnlyBadge: 'PODCAST AUDIO • TYLKO DŹWIĘK',
    podcastLoginRequired: 'Zaloguj się, aby zabrać głos w pokoju podcastowym.',
    podcastOfflineErr: 'Offline – wymagane jest połączenie z internetem.',
    podcastMicBlocked: 'Dostęp do mikrofonu zablokowany. Zezwól na mikrofon, aby mówić na scenie.'
  },
  hu: {
    liveFilterPodcast: '🎙️ Podcast',
    podcastHostRole: 'Házigazda',
    podcastSpeakerRole: 'Felszólaló',
    podcastRequestsTitle: 'Felszólalási kérelmek',
    podcastInviteStageBtn: 'Színpadra hívás',
    podcastMicOff: 'Mikrofon kikapcsolva',
    podcastMicOn: 'Mikrofon bekapcsolva',
    podcastLeaveStageBtn: 'Színpad elhagyása',
    podcastHandRaiseBtn: 'Kéz feltartása',
    podcastHandLowerBtn: 'Kéz leengedése',
    podcastAudioOnlyBadge: 'AUDIÓ PODCAST • CSAK HANG',
    podcastLoginRequired: 'Jelentkezz be a podcast szobában való jelentkezéshez.',
    podcastOfflineErr: 'Offline – ehhez internetkapcsolat szükséges.',
    podcastMicBlocked: 'Mikrofon-hozzáférés letiltva. Engedélyezd a mikrofont a beszédhez.'
  },
  uk: {
    liveFilterPodcast: '🎙️ Подкаст',
    podcastHostRole: 'Ведучий',
    podcastSpeakerRole: 'Спікер',
    podcastRequestsTitle: 'Запити на слово',
    podcastInviteStageBtn: 'На сцену',
    podcastMicOff: 'Мікрофон вимкнено',
    podcastMicOn: 'Мікрофон увімкнено',
    podcastLeaveStageBtn: 'Зійти зі сцени',
    podcastHandRaiseBtn: 'Підняти руку і говорити',
    podcastHandLowerBtn: 'Опустити руку',
    podcastAudioOnlyBadge: 'АУДІОПОДКАСТ • ЛИШЕ ЗВУК',
    podcastLoginRequired: 'Увійдіть, щоб підняти руку в подкаст-кімнаті.',
    podcastOfflineErr: 'Офлайн – потрібне підключення до інтернету.',
    podcastMicBlocked: 'Доступ до мікрофона заблоковано. Дозвольте мікрофон для виступу.'
  }
};

function mergePodcastTranslations() {
  Object.keys(podcastTranslations).forEach((lang) => {
    if (!translations[lang]) translations[lang] = {};
    Object.assign(translations[lang], podcastTranslations[lang]);
    if (typeof window !== 'undefined') {
      if (!window.translations) window.translations = translations;
      if (!window.translations[lang]) window.translations[lang] = {};
      Object.assign(window.translations[lang], podcastTranslations[lang]);
    }
  });
}

function applyInitialPodcastFilterLabel() {
  try {
    const lang = (
      localStorage.getItem('pure_logic_lang') ||
      localStorage.getItem('lang') ||
      localStorage.getItem('preferred_lang') ||
      'de'
    ).toLowerCase();
    const dict = translations[lang] || translations.de || {};
    document.querySelectorAll('[data-i18n="liveFilterPodcast"]').forEach((el) => {
      if (dict.liveFilterPodcast) el.textContent = dict.liveFilterPodcast;
    });
  } catch (_e) {}
}

mergePodcastTranslations();
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyInitialPodcastFilterLabel);
  } else {
    applyInitialPodcastFilterLabel();
  }
}