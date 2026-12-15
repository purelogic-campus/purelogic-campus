# 🗺️ PROJEKT_MAP.md — PURE LOGIC • GenZ Campus

**Stand:** Vollständiger Abgleich mit der aktuellen Codebasis & Master-To-Do-Liste (**PURE LOGIC v2.2** • Map-Stand 2.9)  
**Plattform:** Progressive Web App (PWA) • Vanilla ES-Module (HTML5 / CSS3 / JavaScript) + Supabase (Auth, PostgreSQL, Storage, Realtime, Edge Functions / `pg_net`) + WebRTC  
**Gesamtstatus To-Do-Liste:** **56 / 63 Punkte erledigt (✅)** • **7 Punkte offen (❌)**

---

## 1. Projektübersicht & Architektur

**PURE LOGIC** ist eine mobile-first und desktop-fähige Campus-Plattform für Studierende in Österreich (mit Fokus auf Wiener Hochschulen). Die Anwendung läuft ohne Build-Step direkt über native ES-Module im Browser und nutzt Supabase als Backend-as-a-Service.

### Technische Hauptkomponenten
- **App-Shell & Styling:** `index.html`, `style.css` (4 Themes: `dark`, `light-dark`, `soft-light`, `light`)
- **PWA & Offline-Layer:** `manifest.json`, `sw.js` (Cache `pure-logic-v2.2.0`), `js/network.js`
- **Core-Logik (`js/`):** `config.js`, `state.js`, `i18n.js`, `auth.js`, `network.js`, `main.js`
- **Feature-Module (`js/features/`):** 34 spezialisierte ES-Module für Feed, Creator-Statistiken, Story-Highlights, QR-Visitenkarte, Job- & Praktikumsbörse, Uni-Mensa-Speisepläne, Hochschul-Mitarbeiter-Verifizierung, Moderations-Log & Melde-System, Live-Streaming, Audio-Only / Podcast-Räume, Live-Moderation, Live-Sanktionen (Timeout/Mute/Ban), durchsuchbare Streamer-Moderationsdatenbank, automatische Streamer-Mail-Benachrichtigung, Creator-Vergütung, Chats, Gruppen, Umfragen, Kalender, Profil, Gamification und Campus-Tools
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
├── style.css                       # Globales Design-System, 4 Themes, Responsive-Grid, #tab-points/.page-topbar, .inline-follow-btn, .creator-stats-*, .podcast-*, .mod-*/.admin-mod-panel, .moddb-* (Streamer-Moderationsdatenbank) & A11y
├── manifest.json                   # PWA-Konfiguration (Standalone, Portrait, Icons)
├── sw.js                           # Service Worker (pure-logic-v2.2.0: Pre-Cache inkl. Flaggen, creator-analytics.js, podcast-room.js, podcast-i18n.js, moderation-i18n.js, moderation-log.js?v=6, live-moderation-mail.js, live-moderation-i18n.js, live-moderation-history.js & live-sanctions.js, Network-First, Offline-Fallback)
├── schema.sql                      # Datenbankschema (users, live_events, moderation_reports/logs, campus_jobs, campus_job_bookmarks, mensa_menus, mensa_menu_votes, creator_view_events, live_streams, live_podcast_speakers, live_stream_moderations, moderation_mail_settings, streamer_moderation_email_notifications, pg_net-Mail-Trigger, Auth-Trigger)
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
    ├── main.js                     # Bootstrap, PWA-Install, Tab-Navigation (inkl. #tab-points), A11y-Modals (inkl. #content-report-modal & #streamer-moderation-db-modal), Reconnect-Sync, Deep-Links, Admin (inkl. Moderations-Log) & Profil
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
        ├── live.js                 # Live-Streaming & Audio-Podcast-Integration (WebRTC Video/Audio, Modus-Umschalter, Canvas-Fallback, Geschenke, Ranking, Auto-Weiterleitung, direkter Folgen-Button & Desktop-Overlay-Chat)
        ├── live-moderation.js      # Moderatoren-Rollenverwaltung im Live-Stream (Ernennen/Entfernen, Sync)
        ├── live-moderation-history.js # Durchsuchbare Streamer-Datenbank für Mutes, Timeouts & Bans inkl. Highlighting, KPIs, Mail-Status, Widerruf, CSV-Export & Offline-Cache (Punkt 61)
        ├── live-moderation-i18n.js # 10-Sprachen-Übersetzungen für die Streamer-Moderationsdatenbank (modDb*-Keys)
        ├── live-moderation-mail.js # Automatische E-Mail-Benachrichtigung an die hinterlegte E-Mail des Streamers nach Timeout/Mute/Ban inkl. Offline-Queue (Punkt 60)
        ├── live-sanctions.js       # Timeout-, Mute- & Bann-Modals, Fallnummern, Sanktions-Checks, Chat-Mute-Banner, OK-Bestätigungs-Popup & Realtime-Moderation (Punkte 55–58)
        ├── match-mittwoch.js       # Automatisches Mittwochs-Theme & schwebende Herzen
        ├── mensa.js                # Uni-Mensa-Speisepläne (6 Wiener Mensen, Datum/Diät-Filter, Allergene, Voting, Offline-Cache)
        ├── moderation.js           # Hassrede-, Rassismus- & Beleidigungsfilter inkl. Leetspeak-Normalisierung
        ├── moderation-i18n.js      # 10-Sprachen-Übersetzungen für Melde-Modal, Meldegründe, Status-Pills & Admin-Moderations-Log (mod*-Keys)
        ├── moderation-log.js       # Melde-System für Beiträge & Kommentare (#content-report-modal) sowie Admin-Moderations-Log (#admin-moderation-log-section, moderation_reports, moderation_logs)
        ├── notifications.js        # Browser-Push, In-App-Toasts & lokale Activity-Historie
        ├── podcast-i18n.js         # 10-Sprachen-Übersetzungen für den Audio-Only / Podcast-Raum (direkter Merge in i18n.js)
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
index.html	Definiert Header (PURE LOGIC-Logo, direkter #score-Button zur Punkte- & Campus-Hub-Seite tab-points, 4-Theme-Umschalter, direkter Profil-Button #header-profile-btn mit Unread-Badge zur Profil-Seite tab-profile, Logout, 10-Sprachen-Dropdown), Auth-Gate, Registrierungs-Modal (.ac.at + Passwortkriterien), Haupt-Tabs (tab-lecture-mode, tab-live inkl. 🎙️ Podcast-Filter, tab-reels, tab-feed inkl. 🍽️ Mensa & 💼 Jobs, tab-ranking, tab-global, tab-inbox, tab-points als direkte Punkte- & Campus-Hub-Seite inkl. Creator-Statistiken-Kachel, tab-profile mit eigener .page-topbar & Creator-Statistiken-Direktbuttons, tab-admin), QR-Visitenkarten-Buttons im Profil (#profile-header-qr-btn, #open-qr-card-btn), Creator-Statistiken-Buttons (#profile-header-stats-btn, #open-creator-stats-btn), Story-Highlight- & Staff-Badge-Container, Melde-Modal (#content-report-modal), Admin-Panels (inkl. #admin-moderation-log-section), Bottom-Navigation, Einbindung von qr-card.js, jobs.js, mensa.js, creator-analytics.js & moderation-log.js?v=6 sowie alle Modals inkl. submitBugReport() (+5 P + Screenshot-Upload).
style.css	CSS-Custom-Properties für alle 4 Themes (dark, light-dark, soft-light, light), Light-Mode-Kontrast-Audit, Barrierefreiheit (:focus-visible, .sr-only, prefers-reduced-motion), Desktop-Sidebar-Grid (>= 768px), Responsive Modals (crush-modal-responsive, prof-guide-card), aktive Header-States (#score.active, #header-profile-btn.active, #header-admin-tab-btn.active), .page-topbar & .points-hub-* für direkte Seiten (#tab-points, #tab-profile), .inline-follow-btn-Varianten (Feed-Beiträge, Live-Karten, Live-Fullscreen-Bar, Profil-Modal), Story-Highlight-Rail/Builder/Viewer, .staff-verified-badge-Varianten & Status-Pills, .qr-modal-overlay/.qr-card-surface-Styles, .jobs-* Jobbörsen-Styles, .mensa-* Speiseplan-Styles, .creator-stats-*/.creator-chart-* Analytics-Styles, .live-mode-switch/.podcast-* Podcast-Raum-Styles, .mod-*-Melde- & .admin-mod-panel-Styles, .moddb-*-Styles für die durchsuchbare Streamer-Moderationsdatenbank (#streamer-moderation-db-modal, KPI-Karten, Aktions-/Status-Pills, Treffer-Highlighting, Responsive Mobile-Layout für alle 4 Themes), Kalender-Grid, Offline-Banner & Match-Mittwoch-Animationen.
manifest.json	PWA-Manifest für iOS/Android (PURE LOGIC • GenZ Campus, display: "standalone", orientation: "portrait", start_url: "/purelogic-campus/index.html", Icons 192x192 & 512x512).
sw.js	Service Worker (pure-logic-v2.2.0): Pre-Caching aller statischen Assets, 10 SVG-Flaggen und aller JS-Module inkl. story-highlights.js, staff-verification.js, qr-card.js, jobs.js, mensa.js, creator-analytics.js, podcast-room.js, podcast-i18n.js, moderation-i18n.js, moderation-log.js?v=6, live-moderation-mail.js, live-moderation-i18n.js, live-moderation-history.js & live-sanctions.js; Network-First-Strategie mit Cache-Fallback sowie kontrollierten 503-JSON-/Text-Fallbacks für Supabase-Requests im Offline-Modus.
schema.sql	PostgreSQL-Grundstruktur für users, live_events, moderation_reports, moderation_logs, campus_jobs, campus_job_bookmarks, mensa_menus, mensa_menu_votes, creator_view_events, live_streams (inkl. stream_mode, podcast_topic), live_podcast_speakers, live_stream_moderations, moderation_mail_settings & streamer_moderation_email_notifications inkl. Indizes, RLS-Policies, pg_net-Mail-Versandtrigger trg_enqueue_streamer_moderation_email, Schutz-Trigger trg_protect_sent_moderation_mail sowie Trigger handle_new_user() auf auth.users.
supabase/functions/send-moderation-email/index.ts	Optionale Supabase Edge Function (Deno/TypeScript) für den E-Mail-Versand via Resend-API oder SMTP-Webhook-Relay inkl. DB-Webhook-Unterstützung & db_queue-Fallback.
setup-test-accounts.js	Node.js-Skript (Service Role) zur Validierung, Altlasten-Bereinigung (manuels@pure-logic-at), Auth-Erstellung & users-Upsert für 8 definierte Test-Accounts inkl. verifyDatabaseIntegrity().
3.2 Core-Module (js/)
Datei	Verantwortung & zentrale Funktionen
js/config.js	Initialisiert den Supabase-Client (_supabase, supabase) und bindet window._supabase.
js/state.js	Zentraler state (User, Filter, Live-/WebRTC-/Leaflet-Status) und 4-Theme-Management (setThemeMode, cycleTheme, toggleTheme, pure_logic_theme in localStorage).
js/i18n.js	Enthält translations für 10 Sprachen (de, en, it, bks, tr, es, fr, pl, hu, uk) inkl. Story-Highlights, Hochschul-Mitarbeiter-Verifizierung, QR-Visitenkarte, Job- & Praktikumsbörse, Uni-Mensa-Speiseplan, Creator-Statistiken (creatorStats*), direkte Punkte-/Profil-Seiten (pointsHub*, profilePage*, backToFeedBtn) sowie direktem Folgen-Button (followBtn, followingBtn), stellt window.translations bereit und implementiert changeLanguage(langCode).
js/auth.js	handleLogin(), handleSignup() (strikter .ac.at-Check + min. 8 Zeichen), checkAndCreateUserRecord(), handleForgotPassword(), checkPasswordRecoveryFlow(), resetUser(), initMainApp().
js/network.js	Überwacht online/offline-Events (initNetworkMonitor), steuert das globale Offline-Banner (renderOfflineBanner), zeigt Fallback-Hinweise (renderOfflineFallbackNotice), erkennt Netzwerkfehler (isNetworkError) und kapselt Async-Calls (safeAsyncAction).
js/main.js	Initialisiert Netzwerk-Monitor, Match-Mittwoch, Auth-Listener, Service Worker, beforeinstallprompt (installPWA), openAccessibleModalById / Esc- & Backdrop-A11y (inkl. #content-report-modal & #streamer-moderation-db-modal), retryNetworkSync() (inkl. Sync für offene Modals wie Jobs, Mensa, Creator-Analytics & Streamer-Moderationsdatenbank sowie abgesichertes loadModerationLogAdminPanel()), runTestProfileIntegrityCheck(), uploadAvatarFromDevice(), loadMyStoryHighlights(), loadMyStaffBadgeStatus(), loadStaffVerificationAdminPanel(), abgesicherte loadModerationLogAdminPanel()-Aufrufe (bei initMainAppSession & switchTab('admin')), handleQrProfileDeepLink(), openCampusJobsModal(), openCampusMensaModal(), openCreatorAnalyticsModal(), openStreamerModerationDbModal(), closeStreamerModerationDbModal(), refreshStreamerModerationDb(), switchTab() (inkl. direkter Seiten points & profile, syncPointsPageSummary() & Header-Active-Sync, abwärtskompatiblem togglePointsDropdown-Alias), Leaflet-Admin-Karte (initAdminMap), GPS-Drops (handleCreateCampusDrop), saveMyProfile() und shareProfileCard().
3.3 Feature-Module (js/features/)
Datei	Verantwortung & zentrale Funktionen
avatarUpload.js	Gerätespeicher-Upload für Profilbilder in Bucket avatars mit Data-URL-Fallback und Live-DOM-Update (uploadProfileAvatarFromDevice, initDeviceAvatarUpload).
board.js	Schwarzes Brett & Marktplatz (blackboard_posts): Erstellen mit Moderations-Check, Kategorien, Profil-, Staff-Badge- & DM-Verknüpfung, A11y-Dialog & localStorage-Cache bei Offline.
calendar.js	Campus-Event-Kalender (campus_events): Monatsansicht (shiftCalendarMonth), Kategorie- & Uni-Filter, Event-Erstellung, RSVP-Zusage (toggleEventRsvp), .ics-Kalenderexport (downloadEventIcs) & Offline-Fallback.
creator-analytics.js	Statistiken-Dashboard für Content Creators (media_posts, live_streams, comments, follows, creator_view_events): Modal openCreatorAnalyticsModal(), Zeitraum-Filter (7/30/90 Tage) mit Trend-Vergleich zur Vorperiode, Kennzahlen-Umschalter (all, posts, live, engagement), interaktives SVG-Balken-/Liniendiagramm (selectCreatorAnalyticsDay) inkl. Tages-Detail-Pills, KPI-Karten (Aufrufe, Ø/Tag, Engagement-Rate, Follower), Top-Beiträge/Top-Streams, CSV-Export (exportCreatorAnalyticsCsv) & localStorage-Offline-Cache.
creator-rewards.js	Vergütungs- & Creator-Studio (CREATOR_TIERS: Newcomer, Affiliate, Partner, Legend; Monats-Quests claimCreatorMilestone; Prämien-Shop redeemCreatorReward mit Gutschein-Codes; individuelles openCheerTipModal mit 2× Monatsranking-Punkten).
crush.js	Anonymes Crush-Radar (crushes): Eintragen per E-Mail oder @handle, Duplikatschutz, gegenseitiger Match-Check (checkCrushMatches), Anzeige geheimer Hinweise, Blind-Date- & DM-Sprung, Responsive-Layout & Offline-Fallback.
dm.js	Direct Messaging (direct_messages): Konversations-Sidebar, Ungelesen-Badges, Echtzeit-Sync, Lesebestätigung (✓✓ Gelesen), Smiley-Picker, bis zu 5 Bilder pro Nachricht (media-Bucket + Kompression), Staff-Badge im Partner-Header & Chatliste, Offline-Cache und Ausblenden der Mobile-Bottom-Bar im Chat.
feed.js	Campus-Media-Feed (media_posts, comments, follows, creator_view_events): Modi foryou (Engagement-Score mit Time-Decay), discover, following; Hashtag-Verlinkung & Suche (#feed-search-input, searchByHashtag); IntersectionObserver (Autoplay + Views + creator_view_events-Zeitstempel in incrementPostView()); Likes, Liker-Liste, Kommentare, Melde-Buttons (🚩) an Beiträgen & Kommentaren, direkter Folgen-Button an jedem Beitrag (handleInlineFollowToggle, fetchMyFollowingSet, syncAllFollowButtonsUi, refreshMyFollowerStats), Public-Profile inkl. loadPublicStoryHighlights(), Staff-Badge-Anzeige, direktem Folgen-Button & QR-Visitenkarten-Button, Follow/Unfollow, Bild-Resize (Canvas 1080px), Flash-Drop (claimActiveDrop) & Offline-Cache.
global-chat.js	Campus-Chat (global_messages): Kanal general:all + 6 Unis × 4 Themenbereiche, Mobile-Uni-Dropdown, Smiley-Picker, bis zu 5 Bilder mit Lightbox, Realtime, Staff-Badge neben Absendern, Offline-Cache und Ausblenden der Mobile-Bottom-Bar.
group-chats.js	Vorlesungs- & Studiengang-Gruppenchats (lecture_group_chats, lecture_group_messages): Suche, Uni-Filter, „Meine“-Filter, Gruppe erstellen, Beitreten/Verlassen, Einladungslink kopieren, Staff-Badge im Gruppenchat, Realtime + Polling.
jobs.js	Job- und Praktikumsbörse für Studierende (campus_jobs, campus_job_bookmarks): Modal openCampusJobsModal(), Volltextsuche, Filter nach Anstellungsart (internship, working_student, research, tutoring, part_time, full_time), Arbeitsmodell (onsite, hybrid, remote) und Uni-Fokus; persönliche Merkliste, eigene Inserate (Status Besetzt/Aktiv & Löschen), Staff-Badge-Integration, sichere Bewerbungs-CTAs (Link/mailto:/DM), moderation.js-Check & localStorage-Offline-Cache.
lecture.js	Hörsaal-Fokusmodus (toggleLectureMode) und Export der Vorlesungsnotizen als .txt oder .pdf (saveLectureNotesToFile über jsPDF).
live.js	Vollständiges Live-Streaming & Audio-Podcast-Integration (live_streams, live_chat_messages, channel_subscriptions): WebRTC Peer-to-Peer (RTCPeerConnection, STUN) + Canvas-Frame-Fallback, Setup-Modus-Umschalter (selectStreamMode: Video-Live vs. Podcast / Audio-Raum mit Audio-Only-getUserMedia-Fallback und ohne Canvas-Video-Traffic), <audio>-WebRTC-Wiedergabe, Host-Kamera-/Mikro-Steuerung, 15 Geschenke + WebAudio-Sounds + Animationen, Screen-Tap-Likes, Abos (150 P / 5.000 Ranking-P), 12h-Laufzeit mit 15-Min-Warnung, 30-Min-Inaktivitäts-Timeout mit 2-Min-Warnung, automatische Weiterleitung bei Stream-Ende, Anbindung & Re-Export der ausgelagerten Sanktions-Modals (live-sanctions.js), monatliches Streamer-Ranking, direkter Folgen-Button (toggleStreamHostFollow & loadCombinedFollowingSet) direkt auf Live-Stream-Karten und im Live-Fullscreen-Overlay, Staff-Badges & Desktop-Overlay-Chat mit Transparenz-Regler.
live-moderation.js	Moderatoren-Verwaltung (live_stream_moderators): Host kann Zuschauer zu Moderatoren ernennen/entfernen, Realtime- & WebRTC-Broadcast-Sync der Mod-Rechte.
live-moderation-history.js	Durchsuchbare Streamer-Moderationsdatenbank (live_stream_moderations, streamer_moderation_email_notifications): Modal openStreamerModerationDbModal(), Volltextsuche inkl. Treffer-Highlighting nach Grund/@User/E-Mail/Moderator/Fallnummer, Aktions-Pills (all, ban, mute, timeout), Status- & Sortierfilter, KPI-Karten (inkl. Mail-Zustellstatus), Fallnummer-Kopie (copyModDbCaseNumber), vorzeitige Strafaufhebung (revokeStreamerSanction mit moderation.js-Check), Semikolon-CSV-Export (exportStreamerModerationCsv) & localStorage-Offline-Cache.
live-moderation-i18n.js	10-Sprachen-Übersetzungshelfer (de, en, it, bks, tr, es, fr, pl, hu, uk) für alle modDb*-UI-Labels der Streamer-Moderationsdatenbank (getModDbLabel).
live-moderation-mail.js	Automatische E-Mail-Benachrichtigung an die hinterlegte E-Mail des Streamers nach Mute/Timeout/Ban (resolveStreamerRegisteredEmail, buildModerationEmailPayload, notifyStreamerOfModerationAction, flushPendingModerationEmails, getStreamerModerationEmailLogs): Edge-Function-/DB-Queue-Sync (streamer_moderation_email_notifications), notifications-In-App-Hinweis & localStorage-Offline-Warteschlange mit automatischem Reconnect-Flush.
live-sanctions.js	Ausgelagertes Sanktions- & Strafmodul (live_stream_moderations): Timeout-Modal (openTimeoutModal, submitStreamTimeout), Chat-Mute-Modal (openMuteModal, submitStreamMute), Bann-Modal (openBanModal, submitStreamBan), eindeutige Fallnummern (generateModerationCaseNumber), Sanktions-Checks (checkActiveStreamSanction, checkActiveChatMute), Live-Chat-Mute-Banner (applyViewerChatMuteUi, clearViewerChatMuteUi), großes OK-Bestätigungs-Popup (showStreamSanctionConfirmModal) & Realtime-Moderation (subscribeToStreamModerations, setLiveSanctionsContext).
match-mittwoch.js	Aktiviert mittwochs automatisch das match-mittwoch-active-Theme inkl. schwebender Hintergrund-Herzen (initMatchMittwochTheme) und Verknüpfung zum Crush-Radar.
mensa.js	Uni-Mensa-Speiseplan-Integration (mensa_menus, mensa_menu_votes): Modal openCampusMensaModal() für 6 Wiener Hochschul-Mensen (inkl. Adresse & Öffnungszeiten), Datums-/Wochentags-Navigation (Heute, Morgen, Datum), Ernährungs-Filter (classic, veggie, vegan, soup, dessert), Allergen-Legende, Volltextsuche, „Schmeckt 👍“-Voting, Community-/Admin-Eintragung tagesaktueller Gerichte mit moderation.js-Check & Staff-Badge sowie Standard-Wochenplan-Fallback & localStorage-Offline-Cache.
moderation.js	Wort- & Leetspeak-Normalisierungsfilter gegen Hassrede, Rassismus, Mobbing & Gewalt (containsForbiddenContent, sanitizeText, validateInputOrAlert).
moderation-i18n.js	10-Sprachen-Übersetzungsmodul (de, en, it, bks, tr, es, fr, pl, hu, uk) für alle mod*-Keys (Melde-Modal, Meldegründe, Status-Pills & Admin-Moderations-Log); erweitert translations aus js/i18n.js und window.translations direkt zur Laufzeit.
moderation-log.js	Melde-System & Admin-Moderations-Log (moderation_reports, moderation_logs): Melde-Modal (#content-report-modal) für Beiträge & Kommentare mit Meldegründen, Duplikatschutz & moderation.js-Check sowie Admin-Panel (#admin-moderation-log-section, loadModerationLogAdminPanel()) mit Status-Pills, Moderation (Freigeben/Ausblenden/Löschen) und Audit-Log-Karten.
notifications.js	Browser-Push (requestPushPermission), Service-Worker-Notifications, In-App-Toasts (showInAppNotification), Realtime-Listener für Likes/Kommentare/Follows und vollständige Activity-Historie (getActivityHistory, Filter, Unread-Badges, Sync mit notifications).
podcast-i18n.js	10-Sprachen-Übersetzungsmodul (de, en, it, bks, tr, es, fr, pl, hu, uk) für den Podcast-Filter & die Audio-Bühne; erweitert translations aus js/i18n.js und window.translations direkt zur Laufzeit.
podcast-room.js	Audio-Only / Podcast-Raum-Bühne (live_podcast_speakers): isPodcastStream(), initPodcastRoomStage(), cleanupPodcastRoom(), handlePodcastSignal(), „✋ Hand heben“ (togglePodcastHandRaise), Co-Sprecher-Freischaltung (approvePodcastSpeaker, togglePodcastSpeakerMute, removePodcastSpeaker), Multi-Peer-Audio-WebRTC für Co-Sprecher (togglePodcastSelfMic, leavePodcastStage) sowie WebAudio-AnalyserNode-Echtzeit-Pegel-Visualisierung (attachPodcastAudioAnalyser).
polls.js	Umfragen für Beiträge & Stories (campus_polls, campus_poll_votes): Builder direkt im Beitrags-Upload-Modal (publishPostWithOptionalPoll), separates Erstell-Modal, Live-Prozentbalken & Offline-Fallback.
profguide.js	Prof-Rating & Survival Guide (prof_reviews): Durchschnitts-Summary-Leiste, Suche nach Prof/Fach/Kommentar, neue Bewertung (+15 P), Staff-Badge bei Review-Autoren & Offline-Cache.
profile.js	Profil-Ansicht & nahtlose Einbindung von Story-Highlights (loadMyStoryHighlights), Staff-Badge-Status (loadMyStaffBadgeStatus), Activity-Feed (mountProfileActivityFeed, loadProfileData, openProfileView) & Push-Steuerung.
qr-card.js	Dynamischer Offline-QR-Code-Generator (ISO/IEC 18004, GF(256) + Reed-Solomon + Masking ohne CDN) für Campus-Visitenkarten (openQrBusinessCardModal, generateQrMatrix, renderQrSvgString), umschaltbar zwischen Campus-Profil-Deep-Link (?profile=...) und vCard 3.0, 3 Farbstile, E-Mail-/Score-Toggles, PNG-Visitenkarten-Export (downloadQrBusinessCardPng), Link-Kopie, Web-Share (shareQrBusinessCard) & Deep-Link-Auflösung (handleQrProfileDeepLink).
quiz.js	Tägliches Campus-Quiz mit 15-Sekunden-Countdown, sofortigem Feedback, +25 P Gutschrift in users und Offline-Fehlerhandling.
ranking.js	Wiener Uni-Duell (Pro-Kopf-Berechnung über VIENNA_UNIS) & Wall of Fame (Top 100 nach logic_score) inkl. Staff-Badges, Offline-Cache und Retry-Button.
staff-verification.js	Verifizierungs-Badge-System für offizielle Hochschul-Mitarbeiter (users-Staff-Felder, staff_verification_requests): Gebündelter Badge-Cache (prefetchStaffBadges, getStaffMetaForEmail, localStorage-Offline-Cache), barrierefreier Badge-Renderer (renderStaffBadgeHtml), Detail-Info-Modal, Antrags-Modal mit .ac.at- & moderation.js-Check (openStaffVerificationModal, submitStaffVerificationRequest), Profil-Status-Steuerung (loadMyStaffBadgeStatus) sowie Admin-Prüf- & Direktvergabe-Panel (loadStaffVerificationAdminPanel, approveStaffVerificationRequest, rejectStaffVerificationRequest, adminAssignStaffBadgeDirectly, adminRevokeStaffBadge).
story-highlights.js	Story-Highlights im eigenen & öffentlichen Profil (story_highlights, story_highlight_items): Highlight-Ringe mit Cover-Vorschau, Builder-Modal (openHighlightBuilderModal inkl. Foto-/Video-Upload in campus_media, Auswahl aus media_posts, Cover-Pick, Bearbeiten/Löschen & moderation.js-Check), Vollbild-Story-Viewer (openStoryHighlightViewer mit Segment-Fortschrittsbalken, Video-/Bild-Auto-Advance, Pause, Tastatur-A11y & klickbaren Hashtags) sowie localStorage-Offline-Cache.
4. Datenmodell (Supabase Tabellen, Storage & Realtime)
4.1 Datenbank-Tabellen
Nutzer & Social Graph: users (inkl. Staff-Verifizierungsspalten), follows, user_follows, crushes, notifications, staff_verification_requests
Feed, Stories & Analytics: media_posts, comments, campus_polls, campus_poll_votes, campus_drops, story_highlights, story_highlight_items, creator_view_events
Kommunikation & Gruppen: global_messages, direct_messages, lecture_group_chats, lecture_group_messages
Campus-Tools: blackboard_posts, campus_events, campus_jobs, campus_job_bookmarks, mensa_menus, mensa_menu_votes, prof_reviews, bug_reports
Live-Streaming & Creator-System: live_streams (inkl. stream_mode, podcast_topic), live_podcast_speakers, live_chat_messages, channel_subscriptions, live_stream_moderations, live_stream_moderators, moderation_mail_settings, streamer_moderation_email_notifications, creator_milestone_claims, creator_reward_redemptions
Moderation & Schema-Basis (schema.sql): live_events, moderation_reports, moderation_logs, campus_jobs, campus_job_bookmarks, mensa_menus, mensa_menu_votes, creator_view_events, live_streams, live_podcast_speakers, live_stream_moderations, moderation_mail_settings, streamer_moderation_email_notifications + Trigger on_auth_user_created, trg_enqueue_streamer_moderation_email, trg_protect_sent_moderation_mail
4.2 Storage Buckets
avatars: Profilbilder (vom Gerät hochgeladen)
campus_media: Feed-Videos und -Bilder (auf max. 1080px skaliert) sowie Story-Highlight-Medien (highlights/)
media: Chat-Bildanhänge (campus-chat/, dm-chat/) und Bug-Report-Screenshots (bug-reports/)
5. Master-To-Do-Liste (Abgeglichener Gesamtstand)
✅ Erledigte Punkte (56 / 63)
Auth, Sicherheit & Basis: Punkt 1 (.ac.at-Verifizierung), Punkt 2 (Passwort-Recovery), Punkt 8 (Auto-Logout & Cache-Clear), Punkt 9 (Session-Persistenz), Punkt 12 (Rassismus-/Beleidigungsfilter), Punkt 21 (DB-Integritätsprüfung für Test-Profile), Punkt 35 (Verifizierungs-Badge-System für offizielle Hochschul-Mitarbeiter), Punkt 36 (Moderations-Log für gemeldete Beiträge und Kommentare).
Feed, Profil & Social: Punkt 3 (Hashtag-Verlinkung & Feed-Suche), Punkt 4 (Share-Funktion), Punkt 5 (Profil bearbeiten & Avatar-Upload), Punkt 14 (Follow-System), Punkt 16 (Push-Benachrichtigungen), Punkt 17 (Autoplay beim Scrollen), Punkt 27 (Lokale Benachrichtigungs-Historie), Punkt 28 (Autor-Avatar & Name klickbar), Punkt 29 (Views, Likes & Kommentare), Punkt 30 („For You“-Engagement-Algorithmus), Punkt 33 (Umfragen in Beiträgen & Stories), Punkt 34 (Story-Highlight-Funktion im Profil), Punkt 38 (Dynamischer QR-Code-Generator für Visitenkarten im Campus-Profil), Punkt 43 (Statistiken-Dashboard für Content Creators: Aufrufe über Zeit, Reichweite, Engagement & CSV-Export), Punkt 47 (Folgen-Button direkt an Beiträgen, Live-Streams und Profilen ohne Suchen erreichbar).
Kommunikation & Campus-Features: Punkt 6 (Campus-Ranking / Bestenliste), Punkt 7 (Flash-Drops), Punkt 10 (Uni-Duell & Match-Mittwoch), Punkt 11 (Fehler-melden-Tool mit Screenshot & +5 P), Punkt 13 (Crush-Radar & mobiles Prof-Rating), Punkt 15 (Campus-Quiz & Schwarzes Brett), Punkt 20 (Admin-Dashboard & GPS-Karte), Punkt 26 (Integrierter Event-Kalender mit RSVP & .ics), Punkt 31 (Direct Messaging inkl. Lesebestätigung, Smileys & 5 Bildern), Punkt 32 (Gruppenchats für Vorlesungen & Studiengänge), Punkt 39 (Job- und Praktikumsbörse für Studierende), Punkt 40 (Uni-Mensa-Speiseplan-Integration).
UI, Performance, A11y & PWA: Punkt 22 (Performance & Service-Worker-Cache), Punkt 23 (Fehlerhandling & Offline-Fallback über network.js & sw.js), Punkt 24 (A11y & Kontrastprüfungen), Punkt 25 (4-Theme-Umschalter & Persistenz), Punkt 46 (PWA Manifest & App-Icons 192x192 / 512x512), Punkt 48 (Dropdown-Menüs bei Punkten und Profil durch eigene, direkte Seiten #tab-points und #tab-profile ersetzt).
Live-Streaming, Moderation & Creator: Punkt 18 (WebRTC-Übertragung & Canvas-Fallback), Punkt 19 (Live-Zuschauerzähler, Geschenke & Sounds), Punkt 37 (30-Min-Inaktivitäts-Timeout & 12h-Streamlimit), Punkt 44 (Audio-Only / Podcast-Raum im Live-Bereich inkl. Bühne, Hand heben, Co-Sprecher-Audio & Echtzeit-Pegelring), Punkt 52 (Creator-Vergütungssystem: Partner-Level, Meilensteine, Prämien-Shop & Cheers), Punkt 53 (Monatliches Streamer-Ranking), Punkt 54 (Auto-Weiterleitung bei Stream-Ende), Punkt 55 (Streamer-Timeout 10/30/60 Min.), Punkt 56 (Großes OK-Bestätigungs-Popup bei Timeout/Ban), Punkt 57 (Streamer-Bann 1/3/6 Monate oder permanent mit Fallnummer), Punkt 58 (Chat-Mute 10/30/60 Min.), Punkt 59 (Moderatoren-Rolle im Live-Stream), Punkt 60 (Automatische E-Mail-Benachrichtigung an die hinterlegte E-Mail des Streamers nach jeder Moderations-/Strafaktion), Punkt 61 (Durchsuchbare Datenbank / Übersicht für Streamer mit Gründen für Mutes, Timeouts und Bans inkl. Fallnummern, Widerruf, Mail-Status & CSV-Export), Punkt 63 (Web-Live-Vorschaubild & mobiles Top-Overlay ohne Überlappung).
❌ Noch fehlende Punkte (7 / 63)
Punkt 41: Lernpartner-Matching-Modul (Study Buddy Finder)
Punkt 42: Export-Funktion für persönliche Profildaten (DSGVO-Konformität)
Punkt 45: Feedback-Widget am Ende des Feeds
Punkt 49: Registrierung für Nicht-Studierende mit normaler E-Mail-Adresse ermöglichen (inkl. Recht für Studierende, Nicht-Studierenden zu folgen)
Punkt 50: Datenschutz-Einstellung bei Studierenden: Kontaktaufnahme durch Nicht-Studierende erlauben/blockieren
Punkt 51: Datenschutz-Einstellung bei Studierenden: Ausspielung studentischer Beiträge an Nicht-Studierende erlauben/blockieren
Punkt 62: Entbannungsantrag für gebannte Zuschauer (über Nachricht + Fallnummer an den Streamer stellen)