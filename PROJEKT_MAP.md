# 🗺️ PROJEKT_MAP.md — PURE LOGIC • GenZ Campus

**Stand:** Vollständiger Abgleich mit der aktuellen Codebasis & Master-To-Do-Liste (**PURE LOGIC v2.2** • Map-Stand 3.0)  
**Plattform:** Progressive Web App (PWA) • Vanilla ES-Module (HTML5 / CSS3 / JavaScript) + Supabase (Auth, PostgreSQL, Storage, Realtime, Edge Functions / `pg_net`) + WebRTC  
**Gesamtstatus To-Do-Liste:** **57 / 63 Punkte erledigt (✅)** • **6 Punkte offen (❌)**

---

## 1. Projektübersicht & Architektur

**PURE LOGIC** ist eine mobile-first und desktop-fähige Campus-Plattform für Studierende in Österreich (mit Fokus auf Wiener Hochschulen). Die Anwendung läuft ohne Build-Step direkt über native ES-Module im Browser und nutzt Supabase als Backend-as-a-Service.

### Technische Hauptkomponenten
- **App-Shell & Styling:** `index.html`, `style.css` (4 Themes: `dark`, `light-dark`, `soft-light`, `light`)
- **PWA & Offline-Layer:** `manifest.json`, `sw.js` (Cache `pure-logic-v2.2.1`), `js/network.js`
- **Core-Logik (`js/`):** `config.js`, `state.js`, `i18n.js`, `auth.js`, `network.js`, `main.js`
- **Feature-Module (`js/features/`):** 35 spezialisierte ES-Module für Feed, Creator-Statistiken, Story-Highlights, QR-Visitenkarte, Job- & Praktikumsbörse, Uni-Mensa-Speisepläne, Hochschul-Mitarbeiter-Verifizierung, Moderations-Log & Melde-System, Live-Streaming, Audio-Only / Podcast-Räume, Live-Moderation, Live-Sanktionen (Timeout/Mute/Ban), durchsuchbare Streamer-Moderationsdatenbank, Entbannungsanträge mit Fallnummer, automatische Streamer-Mail-Benachrichtigung, Creator-Vergütung, Chats, Gruppen, Umfragen, Kalender, Profil, Gamification und Campus-Tools
- **Datenbank, Edge Functions & Tooling:** `schema.sql`, `supabase/functions/send-moderation-email/index.ts` (optionales Edge-Function-Relay), `setup-test-accounts.js`
- **Assets (`icons/`):** 2 PWA-App-Icons (`icon-192.png`, `icon-512.png`) und 10 Länderflaggen (`bks`, `de`, `en`, `es`, `fr`, `hu`, `it`, `pl`, `tr`, `uk`)
- **Externe Bibliotheken (CDN in `index.html`):**
  - `@supabase/supabase-js@2` (Datenbank, Auth, Realtime, Storage)
  - `Leaflet 1.9.4` (Admin-Karte für GPS-Campus-Drops)
  - `jsPDF 2.5.1` (PDF-Export im Hörsaal-Fokusmodus)

---

## 2. Vollständige Verzeichnis- & Dateistruktur

```text
/
├── index.html                      # App-Shell, Header, Auth-Gate, Tabs (inkl. #tab-live 🎙️ Podcast, #tab-points & #tab-profile), Modals (inkl. #content-report-modal), Admin (#admin-moderation-log-section) & Bug-Report-Flow
├── style.css                       # Globales Design-System, 4 Themes, Responsive-Grid, #tab-points/.page-topbar, .inline-follow-btn, .creator-stats-*, .podcast-*, .mod-*/.admin-mod-panel, .moddb-* (Streamer-Moderationsdatenbank), .appeal-* (Entbannungsanträge) & A11y
├── manifest.json                   # PWA-Konfiguration (Standalone, Portrait, Icons)
├── sw.js                           # Service Worker (pure-logic-v2.2.1: Pre-Cache inkl. Flaggen, creator-analytics.js, podcast-room.js, podcast-i18n.js, moderation-i18n.js, moderation-log.js?v=6, live-moderation-mail.js, live-moderation-i18n.js, live-moderation-history.js, live-unban-appeals.js & live-sanctions.js, Network-First, Offline-Fallback)
├── schema.sql                      # Datenbankschema (users, live_events, moderation_reports/logs, campus_jobs, campus_job_bookmarks, mensa_menus, mensa_menu_votes, creator_view_events, live_streams, live_podcast_speakers, live_stream_moderations, live_stream_unban_appeals, moderation_mail_settings, streamer_moderation_email_notifications, pg_net-Mail-Trigger, Auth-Trigger)
├── setup-test-accounts.js          # Admin-Seed-Skript für 8 Test-Accounts, Altlasten-Cleanup & DB-Integrität
├── PROJEKT_MAP.md                  # Projektübersicht & Architektur-Dokumentation
├── supabase/
│   └── functions/
│       └── send-moderation-email/
│           └── index.ts            # Optionale Edge Function für Resend-/SMTP-Webhook-Versand nach Live-Moderation (Punkt 60)
├── icons/
│   ├── icon-192.png                # PWA App-Icon 192x192
│   ├── icon-512.png                # PWA App-Icon 512x512
│   └── flags/
│       ├── bks.svg                 # Sprachflagge Bosnisch/Kroatisch/Serbisch (BKS)
│       ├── de.svg                  # Sprachflagge Deutsch (DE)
│       ├── en.svg                  # Sprachflagge Englisch (EN)
│       ├── es.svg                  # Sprachflagge Spanisch (ES)
│       ├── fr.svg                  # Sprachflagge Französisch (FR)
│       ├── hu.svg                  # Sprachflagge Ungarisch (HU)
│       ├── it.svg                  # Sprachflagge Italienisch (IT)
│       ├── pl.svg                  # Sprachflagge Polnisch (PL)
│       ├── tr.svg                  # Sprachflagge Türkisch (TR)
│       └── uk.svg                  # Sprachflagge Ukrainisch (UK)
└── js/
    ├── config.js                   # Supabase-Client-Instanz (_supabase / supabase)
    ├── state.js                    # Globaler App-State & 4-Theme-Persistenz (pure_logic_theme)
    ├── i18n.js                     # Übersetzungen für 10 Sprachen & DOM-Übersetzungshelfer
    ├── auth.js                     # Login, .ac.at-Signup, Passwort-Recovery, Logout, initMainApp
    ├── network.js                  # Online/Offline-Monitor, Banner, Fallback-Box & safeAsyncAction
    ├── main.js                     # Bootstrap, PWA-Install, Tab-Navigation (inkl. #tab-points), A11y-Modals (inkl. #content-report-modal, #streamer-moderation-db-modal & #unban-appeal-modal), Reconnect-Sync (inkl. flushPendingUnbanAppeals), Deep-Links, Admin (inkl. Moderations-Log) & Profil
    └── features/
        ├── avatarUpload.js         # Profilbild-Upload vom Gerät (Bucket 'avatars' + Data-URL-Fallback)
        ├── board.js                # Schwarzes Brett & Campus-Marktplatz (Offline-Cache, DM-Sprung & Staff-Badge)
        ├── calendar.js             # Event-Kalender (Monatsansicht, Uni-/Kategoriefilter, RSVP, .ics-Export)
        ├── creator-analytics.js    # Statistiken-Dashboard für Content Creators (Aufrufe über Zeit, SVG-Chart, KPIs, Top-Inhalte, CSV-Export & Offline-Cache)
        ├── creator-rewards.js      # Creator-Studio, Partner-Level, Meilensteine, Prämien-Shop & Cheers
        ├── crush.js                # Anonymes Crush-Radar, Match-Check & Blind-Date-Hinweise
        ├── dm.js                   # Direktnachrichten (Konversationsliste, Lesebestätigung, Smileys, 5 Bilder, Staff-Badge)
        ├── feed.js                 # Media-Feed (For You, Discover, Following, Hashtag-Suche, Likes, Kommentare, Melde-Buttons 🚩, View-Events, direkter Folgen-Button, Staff-Badge & QR-Link)
        ├── global-chat.js          # Campus-Chat nach Hochschulen & Kanälen (Smileys, 5 Bilder, Offline-Cache, Staff-Badge)
        ├── group-chats.js          # Vorlesungs- & Studiengang-Gruppenchats (Suche, Join/Leave, Realtime, Staff-Badge)
        ├── jobs.js                 # Job- & Praktikumsbörse (Typ-/Modell-/Uni-Filter, Merkliste, Inserate, DM/Mail/Link, Offline-Cache)
        ├── lecture.js              # Hörsaal-Fokusmodus & Notizen-Export (.txt / .pdf)
        ├── live.js                 # Live-Streaming & Audio-Podcast-Integration (WebRTC Video/Audio, Modus-Umschalter, Canvas-Fallback, Geschenke, Ranking, Auto-Weiterleitung, direkter Folgen-Button, Entbannungsantrags-Button & Desktop-Overlay-Chat)
        ├── live-moderation.js      # Moderatoren-Rollenverwaltung im Live-Stream (Ernennen/Entfernen, Sync)
        ├── live-moderation-history.js # Durchsuchbare Streamer-Datenbank für Mutes, Timeouts, Bans & Entbannungsanträge (Tab 🙏 Entbannungsanträge, Highlighting, KPIs, Mail-Status, Widerruf/Genehmigung/Ablehnung, CSV-Export & Offline-Cache) (Punkte 61 & 62)
        ├── live-moderation-i18n.js # 10-Sprachen-Übersetzungen für die Streamer-Moderationsdatenbank & Entbannungsanträge (modDb*- & unbanAppeal*-Keys)
        ├── live-moderation-mail.js # Automatische E-Mail-Benachrichtigung an die hinterlegte E-Mail des Streamers nach Timeout/Mute/Ban inkl. Offline-Queue (Punkt 60)
        ├── live-sanctions.js       # Timeout-, Mute- & Bann-Modals, Fallnummern, Sanktions-Checks (inkl. DB-Revoke-Sync), Chat-Mute-Banner, OK-Bestätigungs-Popup (inkl. direktem Entbannungsantrags-Button) & Realtime-Moderation (Punkte 55–58 & 62)
        ├── live-unban-appeals.js   # Entbannungsanträge für gebannte Zuschauer (Nachricht + Fallnummer an den Streamer, Fallnummer-Prüfung, Statusübersicht, Rückzug, Streamer-Entscheidung inkl. Bann-Widerruf & Offline-Queue) (Punkt 62)
        ├── match-mittwoch.js       # Automatisches Mittwochs-Theme & schwebende Herzen
        ├── mensa.js                # Uni-Mensa-Speisepläne (6 Wiener Mensen, Datum/Diät-Filter, Allergene, Voting, Offline-Cache)
        ├── moderation.js           # Hassrede-, Rassismus- & Beleidigungsfilter inkl. Leetspeak-Normalisierung
        ├── moderation-i18n.js      # 10-Sprachen-Übersetzungen für Melde-Modal, Meldegründe, Status-Pills & Admin-Moderations-Log (mod*-Keys)
        ├── moderation-log.js       # Melde-System für Beiträge & Kommentare (#content-report-modal) sowie Admin-Moderations-Log (#admin-moderation-log-section, moderation_reports, moderation_logs)
        ├── notifications.js        # Browser-Push, In-App-Toasts & lokale Activity-Historie
        ├── podcast-i18n.js         # 10-Sprachen-Übersetzungen für den Podcast-Filter & die Audio-Bühne (direkter Merge in i18n.js)
        ├── podcast-room.js         # Audio-Only / Podcast-Raum (Bühne, Hand heben, Co-Sprecher-Freischaltung, Multi-Peer-Audio-WebRTC & WebAudio-Pegelring)
        ├── polls.js                # Umfragen in Beiträgen & Stories (Upload-Builder, Live-Prozentbalken)
        ├── profguide.js            # Prof-Rating & Survival Guide (Summary-Stats, Filter, +15 P Review, Staff-Badge)
        ├── profile.js              # Profil-Ansicht, Story-Highlights, Staff-Verifizierung, Activity-Feed & Push-Steuerung
        ├── qr-card.js              # Dynamischer Offline-QR-Code-Generator, Campus-Visitenkarte (Link/vCard), PNG-Export & Deep-Link
        ├── quiz.js                 # Tägliches Campus-Quiz (15s-Timer, +25 P, Offline-Hinweis)
        ├── ranking.js              # Wiener Uni-Duell (Pro-Kopf) & Top 100 Wall of Fame (mit Offline-Cache & Staff-Badge)
        ├── staff-verification.js   # Verifizierungs-Badge-System für offizielle Hochschul-Mitarbeiter (Antrag, Admin-Prüfung, Badge-Renderer)
        └── story-highlights.js     # Story-Highlight-Ringe, Builder (Upload & Post-Auswahl) & Vollbild-Viewer
3. Detaillierte Modul- & Datei-Referenz
3.1 Root-Dateien, PWA-Layer & Edge Functions
Datei	Verantwortung & zentrale Funktionen
index.html	Definiert Header (PURE LOGIC-Logo, direkter #score-Button zur Punkte- & Campus-Hub-Seite tab-points, 4-Theme-Umschalter, direkter Profil-Button #header-profile-btn mit Unread-Badge zur Profil-Seite tab-profile, Logout, 10-Sprachen-Dropdown), Auth-Gate, Registrierungs-Modal (.ac.at + Passwortkriterien), Haupt-Tabs (tab-lecture-mode, tab-live inkl. 🎙️ Podcast-Filter, tab-reels, tab-feed inkl. 🍽️ Mensa & 💼 Jobs, tab-ranking, tab-global, tab-inbox, tab-points inkl. Creator-Statistiken-, Straf-DB- & Entbannungsantrags-Kachel, tab-profile, tab-admin), QR-Visitenkarten- & Creator-Statistiken-Buttons, Melde-Modal (#content-report-modal), Admin-Panels, Bottom-Navigation, Einbindung inkl. live-unban-appeals.js sowie Modals inkl. submitBugReport() (+5 P + Screenshot-Upload).
style.css	CSS-Custom-Properties für alle 4 Themes (dark, light-dark, soft-light, light), Light-Mode-Kontrast-Audit, Barrierefreiheit (:focus-visible, .sr-only, prefers-reduced-motion), Desktop-Sidebar-Grid (>= 768px), Responsive Modals, aktive Header-States, .page-topbar & .points-hub-*, .inline-follow-btn-Varianten, Story-Highlight-Rail/Builder/Viewer, .staff-verified-badge-Varianten, .qr-*-Styles, .jobs-*-Styles, .mensa-*-Styles, .creator-stats-*/.creator-chart-*-Styles, .live-mode-switch/.podcast-*-Styles, .mod-*/.admin-mod-panel-Styles, .moddb-* & .appeal-* für die Streamer-Moderationsdatenbank und Entbannungsanträge, Kalender-Grid, Offline-Banner & Match-Mittwoch-Animationen.
manifest.json	PWA-Manifest für iOS/Android (PURE LOGIC • GenZ Campus, display: "standalone", orientation: "portrait", start_url: "/purelogic-campus/index.html", Icons 192x192 & 512x512).
sw.js	Service Worker (pure-logic-v2.2.1): Pre-Caching aller statischen Assets, 10 SVG-Flaggen und aller JS-Module inkl. live-unban-appeals.js, live-moderation-history.js, live-sanctions.js & moderation-log.js?v=6; Network-First-Strategie mit Cache-Fallback sowie kontrollierten 503-JSON-/Text-Fallbacks für Supabase-Requests im Offline-Modus.
schema.sql	PostgreSQL-Grundstruktur für users, live_events, moderation_reports, moderation_logs, campus_jobs, campus_job_bookmarks, mensa_menus, mensa_menu_votes, creator_view_events, live_streams (inkl. stream_mode, podcast_topic), live_podcast_speakers, live_stream_moderations, live_stream_unban_appeals, moderation_mail_settings & streamer_moderation_email_notifications inkl. Indizes, RLS-Policies, pg_net-Mail-Versandtrigger trg_enqueue_streamer_moderation_email, Schutz-Trigger trg_protect_sent_moderation_mail sowie Trigger handle_new_user() auf auth.users.
supabase/functions/send-moderation-email/index.ts	Optionale Supabase Edge Function (Deno/TypeScript) für den E-Mail-Versand via Resend-API oder SMTP-Webhook-Relay inkl. DB-Webhook-Unterstützung & db_queue-Fallback.
setup-test-accounts.js	Node.js-Skript (Service Role) zur Validierung, Altlasten-Bereinigung (manuels@pure-logic-at), Auth-Erstellung & users-Upsert für 8 definierte Test-Accounts inkl. verifyDatabaseIntegrity().
3.2 Core-Module (js/)
Datei	Verantwortung & zentrale Funktionen
js/config.js	Initialisiert den Supabase-Client (_supabase, supabase) und bindet window._supabase.
js/state.js	Zentraler state (User, Filter, Live-/WebRTC-/Leaflet-Status) und 4-Theme-Management (setThemeMode, cycleTheme, toggleTheme, pure_logic_theme in localStorage).
js/i18n.js	Enthält translations für 10 Sprachen (de, en, it, bks, tr, es, fr, pl, hu, uk) inkl. Story-Highlights, Hochschul-Mitarbeiter-Verifizierung, QR-Visitenkarte, Job- & Praktikumsbörse, Uni-Mensa-Speiseplan, Creator-Statistiken, direkte Punkte-/Profil-Seiten sowie direktem Folgen-Button, stellt window.translations bereit und implementiert changeLanguage(langCode).
js/auth.js	handleLogin(), handleSignup() (strikter .ac.at-Check + min. 8 Zeichen), checkAndCreateUserRecord(), handleForgotPassword(), checkPasswordRecoveryFlow(), resetUser(), initMainApp().
js/network.js	Überwacht online/offline-Events (initNetworkMonitor), steuert das globale Offline-Banner (renderOfflineBanner), zeigt Fallback-Hinweise (renderOfflineFallbackNotice), erkennt Netzwerkfehler (isNetworkError) und kapselt Async-Calls (safeAsyncAction).
js/main.js	Initialisiert Netzwerk-Monitor, Match-Mittwoch, Auth-Listener, Service Worker, beforeinstallprompt, openAccessibleModalById / Esc- & Backdrop-A11y (inkl. #content-report-modal, #streamer-moderation-db-modal & #unban-appeal-modal), retryNetworkSync() (inkl. flushPendingUnbanAppeals() & Modal-Refresh), runTestProfileIntegrityCheck(), uploadAvatarFromDevice(), loadMyStoryHighlights(), loadMyStaffBadgeStatus(), loadStaffVerificationAdminPanel(), loadModerationLogAdminPanel(), handleQrProfileDeepLink(), Modal-Wrapper, switchTab(), Leaflet-Admin-Karte, GPS-Drops, saveMyProfile() und shareProfileCard().
3.3 Feature-Module (js/features/)
Datei	Verantwortung & zentrale Funktionen
avatarUpload.js	Gerätespeicher-Upload für Profilbilder in Bucket avatars mit Data-URL-Fallback und Live-DOM-Update (uploadProfileAvatarFromDevice, initDeviceAvatarUpload).
board.js	Schwarzes Brett & Marktplatz (blackboard_posts): Erstellen mit Moderations-Check, Kategorien, Profil-, Staff-Badge- & DM-Verknüpfung, A11y-Dialog & localStorage-Cache bei Offline.
calendar.js	Campus-Event-Kalender (campus_events): Monatsansicht (shiftCalendarMonth), Kategorie- & Uni-Filter, Event-Erstellung, RSVP-Zusage (toggleEventRsvp), .ics-Kalenderexport (downloadEventIcs) & Offline-Fallback.
creator-analytics.js	Statistiken-Dashboard für Content Creators (media_posts, live_streams, comments, follows, creator_view_events): Modal openCreatorAnalyticsModal(), Zeitraum-Filter (7/30/90 Tage), Kennzahlen-Umschalter, interaktives SVG-Diagramm, KPI-Karten, Top-Beiträge/Top-Streams, CSV-Export & Offline-Cache.
creator-rewards.js	Vergütungs- & Creator-Studio (CREATOR_TIERS: Newcomer, Affiliate, Partner, Legend; Monats-Quests claimCreatorMilestone; Prämien-Shop redeemCreatorReward; individuelles openCheerTipModal).
crush.js	Anonymes Crush-Radar (crushes): Eintragen per E-Mail oder @handle, Duplikatschutz, gegenseitiger Match-Check (checkCrushMatches), Anzeige geheimer Hinweise, Blind-Date- & DM-Sprung, Responsive-Layout & Offline-Fallback.
dm.js	Direct Messaging (direct_messages): Konversations-Sidebar, Ungelesen-Badges, Echtzeit-Sync, Lesebestätigung, Smileys, bis zu 5 Bilder pro Nachricht, Staff-Badge, Offline-Cache und Ausblenden der Mobile-Bottom-Bar im Chat.
feed.js	Campus-Media-Feed (media_posts, comments, follows, creator_view_events): Modi foryou, discover, following; Hashtag-Verlinkung & Suche; IntersectionObserver; Likes, Kommentare, Melde-Buttons (🚩), direkter Folgen-Button, Public-Profile inkl. loadPublicStoryHighlights(), Staff-Badge & QR-Link.
global-chat.js	Campus-Chat (global_messages): Kanal general:all + 6 Unis × 4 Themenbereiche, Mobile-Uni-Dropdown, Smiley-Picker, bis zu 5 Bilder mit Lightbox, Realtime, Staff-Badge neben Absendern & Offline-Cache.
group-chats.js	Vorlesungs- & Studiengang-Gruppenchats (lecture_group_chats, lecture_group_messages): Suche, Uni-Filter, „Meine“-Filter, Gruppe erstellen, Beitreten/Verlassen, Einladungslink kopieren, Staff-Badge & Realtime.
jobs.js	Job- und Praktikumsbörse für Studierende (campus_jobs, campus_job_bookmarks): Modal openCampusJobsModal(), Suche, Filter nach Anstellungsart/Arbeitsmodell/Uni, Merkliste, eigene Inserate, Staff-Badge & Offline-Cache.
lecture.js	Hörsaal-Fokusmodus (toggleLectureMode) und Export der Vorlesungsnotizen als .txt oder .pdf (saveLectureNotesToFile über jsPDF).
live.js	Vollständiges Live-Streaming & Audio-Podcast-Integration (live_streams, live_chat_messages, channel_subscriptions): WebRTC Peer-to-Peer + Canvas-Frame-Fallback, Setup-Modus-Umschalter, <audio>-WebRTC-Wiedergabe, Geschenke, Ranking, 12h-/30-Min-Limits, Auto-Weiterleitung, Sanktionen, Entbannungsantrags-Button im Live-Tab, direkter Folgen-Button, Staff-Badges & Desktop-Overlay-Chat.
live-moderation.js	Moderatoren-Verwaltung (live_stream_moderators): Host kann Zuschauer zu Moderatoren ernennen/entfernen, Realtime- & WebRTC-Broadcast-Sync der Mod-Rechte.
live-moderation-history.js	Durchsuchbare Streamer-Moderationsdatenbank (live_stream_moderations, live_stream_unban_appeals, streamer_moderation_email_notifications): Modal openStreamerModerationDbModal(), Tabs für Strafen (🛡️ Strafen) & Entbannungsanträge (🙏 Entbannungsanträge inkl. Live-Zähler), Volltextsuche mit Highlighting, KPIs, Mail-Status, Widerruf/Genehmigung/Ablehnung, Semikolon-CSV-Export & Offline-Cache (Punkte 61 & 62).
live-moderation-i18n.js	10-Sprachen-Übersetzungshelfer (de, en, it, bks, tr, es, fr, pl, hu, uk) für alle modDb*- und unbanAppeal*-UI-Labels (getModDbLabel).
live-moderation-mail.js	Automatische E-Mail-Benachrichtigung an die hinterlegte E-Mail des Streamers nach Mute/Timeout/Ban inkl. Edge-Function-/DB-Queue-Sync & Offline-Warteschlange (Punkt 60).
live-sanctions.js	Ausgelagertes Sanktions- & Strafmodul (live_stream_moderations): Timeout-, Chat-Mute- & Bann-Modals, Fallnummern, Online-DB- & Cache-Sync (inkl. Bereinigung bei revoked), Chat-Mute-Banner, großes OK-Bestätigungs-Popup mit direktem Entbannungsantrags-Button & Realtime-Moderation (INSERT + UPDATE).
live-unban-appeals.js	Entbannungsanträge für gebannte Zuschauer (live_stream_unban_appeals, live_stream_moderations): Modal openUnbanAppealModal() mit Schnellauswahl aktiver Bans, Fallnummer-Validierung, Nachricht (moderation.js-Check), Duplikatschutz, Status-Historie, Rückzug offener Anträge, Streamer-Entscheidung inkl. automatischem Bann-Widerruf (decideStreamerUnbanAppeal) & Offline-Queue (flushPendingUnbanAppeals) (Punkt 62).
match-mittwoch.js	Aktiviert mittwochs automatisch das match-mittwoch-active-Theme inkl. schwebender Hintergrund-Herzen (initMatchMittwochTheme) und Verknüpfung zum Crush-Radar.
mensa.js	Uni-Mensa-Speiseplan-Integration (mensa_menus, mensa_menu_votes): Modal openCampusMensaModal() für 6 Wiener Hochschul-Mensen, Datums-/Diät-Filter, Allergene, Voting, Community-Eintragung & Offline-Cache.
moderation.js	Wort- & Leetspeak-Normalisierungsfilter gegen Hassrede, Rassismus, Mobbing & Gewalt (containsForbiddenContent, sanitizeText, validateInputOrAlert).
moderation-i18n.js	10-Sprachen-Übersetzungsmodul (de, en, it, bks, tr, es, fr, pl, hu, uk) für alle mod*-Keys (Melde-Modal, Meldegründe, Status-Pills & Admin-Moderations-Log).
moderation-log.js	Melde-System & Admin-Moderations-Log (moderation_reports, moderation_logs): Melde-Modal (#content-report-modal) für Beiträge & Kommentare sowie Admin-Panel (#admin-moderation-log-section).
notifications.js	Browser-Push (requestPushPermission), Service-Worker-Notifications, In-App-Toasts (showInAppNotification), Realtime-Listener und lokale Activity-Historie.
podcast-i18n.js	10-Sprachen-Übersetzungsmodul für den Podcast-Filter & die Audio-Bühne.
podcast-room.js	Audio-Only / Podcast-Raum-Bühne (live_podcast_speakers): Bühne, Hand heben, Co-Sprecher-Freischaltung, Multi-Peer-Audio-WebRTC & WebAudio-Pegelring.
polls.js	Umfragen für Beiträge & Stories (campus_polls, campus_poll_votes): Builder direkt im Beitrags-Upload-Modal, Live-Prozentbalken & Offline-Fallback.
profguide.js	Prof-Rating & Survival Guide (prof_reviews): Durchschnitts-Summary-Leiste, Suche, neue Bewertung (+15 P), Staff-Badge & Offline-Cache.
profile.js	Profil-Ansicht & Einbindung von Story-Highlights, Staff-Badge-Status, Activity-Feed & Push-Steuerung.
qr-card.js	Dynamischer Offline-QR-Code-Generator (ISO/IEC 18004) für Campus-Visitenkarten (openQrBusinessCardModal), Deep-Link (?profile=...), vCard 3.0 & PNG-Export.
quiz.js	Tägliches Campus-Quiz mit 15-Sekunden-Countdown, +25 P Gutschrift in users und Offline-Fehlerhandling.
ranking.js	Wiener Uni-Duell (Pro-Kopf) & Wall of Fame (Top 100) inkl. Staff-Badges & Offline-Cache.
staff-verification.js	Verifizierungs-Badge-System für offizielle Hochschul-Mitarbeiter (staff_verification_requests, Badge-Cache, Antrag & Admin-Prüfung).
story-highlights.js	Story-Highlights im eigenen & öffentlichen Profil (story_highlights, story_highlight_items), Builder & Vollbild-Story-Viewer.
4. Datenmodell (Supabase Tabellen, Storage & Realtime)
4.1 Datenbank-Tabellen
Nutzer & Social Graph: users (inkl. Staff-Verifizierungsspalten), follows, user_follows, crushes, notifications, staff_verification_requests
Feed, Stories & Analytics: media_posts, comments, campus_polls, campus_poll_votes, campus_drops, story_highlights, story_highlight_items, creator_view_events
Kommunikation & Gruppen: global_messages, direct_messages, lecture_group_chats, lecture_group_messages
Campus-Tools: blackboard_posts, campus_events, campus_jobs, campus_job_bookmarks, mensa_menus, mensa_menu_votes, prof_reviews, bug_reports
Live-Streaming & Creator-System: live_streams (inkl. stream_mode, podcast_topic), live_podcast_speakers, live_chat_messages, channel_subscriptions, live_stream_moderations, live_stream_moderators, live_stream_unban_appeals, moderation_mail_settings, streamer_moderation_email_notifications, creator_milestone_claims, creator_reward_redemptions
Moderation & Schema-Basis (schema.sql): live_events, moderation_reports, moderation_logs, campus_jobs, campus_job_bookmarks, mensa_menus, mensa_menu_votes, creator_view_events, live_streams, live_podcast_speakers, live_stream_moderations, live_stream_unban_appeals, moderation_mail_settings, streamer_moderation_email_notifications + Trigger on_auth_user_created, trg_enqueue_streamer_moderation_email, trg_protect_sent_moderation_mail
4.2 Storage Buckets
avatars: Profilbilder (vom Gerät hochgeladen)
campus_media: Feed-Videos und -Bilder (auf max. 1080px skaliert) sowie Story-Highlight-Medien (highlights/)
media: Chat-Bildanhänge (campus-chat/, dm-chat/) und Bug-Report-Screenshots (bug-reports/)
5. Master-To-Do-Liste (Abgeglichener Gesamtstand)
✅ Erledigte Punkte (57 / 63)
Auth, Sicherheit & Basis: Punkt 1 (.ac.at-Verifizierung), Punkt 2 (Passwort-Recovery), Punkt 8 (Auto-Logout & Cache-Clear), Punkt 9 (Session-Persistenz), Punkt 12 (Rassismus-/Beleidigungsfilter), Punkt 21 (DB-Integritätsprüfung für Test-Profile), Punkt 35 (Verifizierungs-Badge-System für offizielle Hochschul-Mitarbeiter), Punkt 36 (Moderations-Log für gemeldete Beiträge und Kommentare).
Feed, Profil & Social: Punkt 3 (Hashtag-Verlinkung & Feed-Suche), Punkt 4 (Share-Funktion), Punkt 5 (Profil bearbeiten & Avatar-Upload), Punkt 14 (Follow-System), Punkt 16 (Push-Benachrichtigungen), Punkt 17 (Autoplay beim Scrollen), Punkt 27 (Lokale Benachrichtigungs-Historie), Punkt 28 (Autor-Avatar & Name klickbar), Punkt 29 (Views, Likes & Kommentare), Punkt 30 („For You“-Engagement-Algorithmus), Punkt 33 (Umfragen in Beiträgen & Stories), Punkt 34 (Story-Highlight-Funktion im Profil), Punkt 38 (Dynamischer QR-Code-Generator für Visitenkarten im Campus-Profil), Punkt 43 (Statistiken-Dashboard für Content Creators: Aufrufe über Zeit, Reichweite, Engagement & CSV-Export), Punkt 47 (Folgen-Button direkt an Beiträgen, Live-Streams und Profilen ohne Suchen erreichbar).
Kommunikation & Campus-Features: Punkt 6 (Campus-Ranking / Bestenliste), Punkt 7 (Flash-Drops), Punkt 10 (Uni-Duell & Match-Mittwoch), Punkt 11 (Fehler-melden-Tool mit Screenshot & +5 P), Punkt 13 (Crush-Radar & mobiles Prof-Rating), Punkt 15 (Campus-Quiz & Schwarzes Brett), Punkt 20 (Admin-Dashboard & GPS-Karte), Punkt 26 (Integrierter Event-Kalender mit RSVP & .ics), Punkt 31 (Direct Messaging inkl. Lesebestätigung, Smileys & 5 Bildern), Punkt 32 (Gruppenchats für Vorlesungen & Studiengänge), Punkt 39 (Job- und Praktikumsbörse für Studierende), Punkt 40 (Uni-Mensa-Speiseplan-Integration).
UI, Performance, A11y & PWA: Punkt 22 (Performance & Service-Worker-Cache), Punkt 23 (Fehlerhandling & Offline-Fallback über network.js & sw.js), Punkt 24 (A11y & Kontrastprüfungen), Punkt 25 (4-Theme-Umschalter & Persistenz), Punkt 46 (PWA Manifest & App-Icons 192x192 / 512x512), Punkt 48 (Dropdown-Menüs bei Punkten und Profil durch eigene, direkte Seiten #tab-points und #tab-profile ersetzt).
Live-Streaming, Moderation & Creator: Punkt 18 (WebRTC-Übertragung & Canvas-Fallback), Punkt 19 (Live-Zuschauerzähler, Geschenke & Sounds), Punkt 37 (30-Min-Inaktivitäts-Timeout & 12h-Streamlimit), Punkt 44 (Audio-Only / Podcast-Raum im Live-Bereich inkl. Bühne, Hand heben, Co-Sprecher-Audio & Echtzeit-Pegelring), Punkt 52 (Creator-Vergütungssystem: Partner-Level, Meilensteine, Prämien-Shop & Cheers), Punkt 53 (Monatliches Streamer-Ranking), Punkt 54 (Auto-Weiterleitung bei Stream-Ende), Punkt 55 (Streamer-Timeout 10/30/60 Min.), Punkt 56 (Großes OK-Bestätigungs-Popup bei Timeout/Ban), Punkt 57 (Streamer-Bann 1/3/6 Monate oder permanent mit Fallnummer), Punkt 58 (Chat-Mute 10/30/60 Min.), Punkt 59 (Moderatoren-Rolle im Live-Stream), Punkt 60 (Automatische E-Mail-Benachrichtigung an die hinterlegte E-Mail des Streamers nach jeder Moderations-/Strafaktion), Punkt 61 (Durchsuchbare Datenbank / Übersicht für Streamer mit Gründen für Mutes, Timeouts und Bans inkl. Fallnummern, Widerruf, Mail-Status & CSV-Export), Punkt 62 (Entbannungsantrag für gebannte Zuschauer über Nachricht + Fallnummer an den Streamer inkl. Genehmigung/Ablehnung in der Streamer-Straf-DB), Punkt 63 (Web-Live-Vorschaubild & mobiles Top-Overlay ohne Überlappung).
❌ Noch fehlende Punkte (6 / 63)
Punkt 41: Lernpartner-Matching-Modul (Study Buddy Finder)
Punkt 42: Export-Funktion für persönliche Profildaten (DSGVO-Konformität)
Punkt 45: Feedback-Widget am Ende des Feeds
Punkt 49: Registrierung für Nicht-Studierende mit normaler E-Mail-Adresse ermöglichen (inkl. Recht für Studierende, Nicht-Studierenden zu folgen)
Punkt 50: Datenschutz-Einstellung bei Studierenden: Kontaktaufnahme durch Nicht-Studierende erlauben/blockieren
Punkt 51: Datenschutz-Einstellung bei Studierenden: Ausspielung studentischer Beiträge an Nicht-Studierende erlauben/blockieren