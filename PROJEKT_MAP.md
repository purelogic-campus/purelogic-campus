# 🗺️ PROJEKT_MAP.md — PURE LOGIC • GenZ Campus

**Stand:** Vollständiger Abgleich mit der aktuellen Codebasis & Master-To-Do-Liste (**PURE LOGIC v2.2** • Map-Stand 3.8)  
**Plattform:** Progressive Web App (PWA) • Vanilla ES-Module (HTML5 / CSS3 / JavaScript) + Supabase (Auth, PostgreSQL, Storage, Realtime, Edge Functions / `pg_net`) + WebRTC  
**Gesamtstatus To-Do-Liste:** **66 / 68 Punkte erledigt (✅)** • **2 Punkte offen (❌)**

---

## 1. Projektübersicht & Architektur

**PURE LOGIC** ist eine mobile-first und desktop-fähige Campus-Plattform für Studierende in Österreich (mit Fokus auf Wiener Hochschulen) sowie Community-Mitglieder. Die Anwendung läuft ohne Build-Step direkt über native ES-Module im Browser und nutzt Supabase als Backend-as-a-Service.

### Technische Hauptkomponenten
- **App-Shell & Styling:** `index.html`, `style.css` (4 Themes: `dark`, `light-dark`, `soft-light`, `light`)
- **PWA & Offline-Layer:** `manifest.json`, `sw.js` (Cache `pure-logic-v2.2.8`), `js/network.js`
- **Core-Logik (`js/`):** `config.js`, `state.js`, `i18n.js`, `auth.js`, `network.js`, `main.js`
- **Feature-Module (`js/features/`):** 44 spezialisierte ES-Module für Konto-Typen/Nicht-Studierende (`account-type-i18n.js`), studentische Datenschutz-Einstellungen für Kontakt & Beitragsausspielung (`privacy-settings.js`, `privacy-settings-i18n.js`), Feed, Feed-Feedback-Widget (Anzeige nach jedem 25. Login, inkl. 10-Sprachen-i18n), DSGVO-Datenexport (inkl. 10-Sprachen-i18n), Creator-Statistiken, Story-Highlights, QR-Visitenkarte, Job- & Praktikumsbörse, Uni-Mensa-Speisepläne, Lernpartner-Matching (Study Buddy Finder), Hochschul-Mitarbeiter-Verifizierung, Moderations-Log & Melde-System, Live-Streaming, Audio-Only / Podcast-Räume, Live-Moderation, Live-Sanktionen (Timeout/Mute/Ban), durchsuchbare Streamer-Moderationsdatenbank, Entbannungsanträge mit Fallnummer, automatische Streamer-Mail-Benachrichtigung, Creator-Vergütung, Chats, Gruppen, Umfragen, Kalender, Profil, Gamification und Campus-Tools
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
├── index.html                      # App-Shell, Header, Auth-Gate, Registrierungs-Modal (Studierende .ac.at & Nicht-Studierende), Tabs (inkl. #tab-live 🎙️ Podcast, #tab-points & #tab-profile inkl. #profile-privacy-settings-box & DSGVO-Export-Buttons), Modals (inkl. #content-report-modal), Einbindung aller Module (inkl. account-type-i18n.js, privacy-settings.js, feed-feedback.js & gdpr-export.js), Admin (#admin-moderation-log-section) & Bug-Report-Flow
├── style.css                       # Globales Design-System, 4 Themes, Responsive-Grid, #tab-points/.page-topbar, .inline-follow-btn, .creator-stats-*, .podcast-*, .mod-*/.admin-mod-panel, .moddb-*, .appeal-*, .study-buddy-*/.sb-*, .feed-feedback-*, .gdpr-*, .reg-account-type-*/.account-type-badge*, .privacy-*/.dm-privacy-banner & A11y
├── manifest.json                   # PWA-Konfiguration (Standalone, Portrait, Icons)
├── sw.js                           # Service Worker (pure-logic-v2.2.8: Pre-Cache inkl. Flaggen, account-type-i18n.js, privacy-settings-i18n.js, privacy-settings.js, creator-analytics.js, podcast-room.js, podcast-i18n.js, moderation-i18n.js, moderation-log.js?v=6, live-moderation-mail.js, live-moderation-i18n.js, live-moderation-history.js, live-unban-appeals.js, live-sanctions.js, feed-feedback-i18n.js, feed-feedback.js, gdpr-export-i18n.js, gdpr-export.js, study-buddy-i18n.js & study-buddy.js, Network-First, Offline-Fallback)
├── schema.sql                      # Datenbankschema (users inkl. is_admin, account_type, is_verified_student, allow_non_student_contact, allow_non_student_posts, login_count & last_feed_feedback_login_count, Spaltenschutz-Trigger & atomare SECURITY DEFINER-RPCs, is_app_admin()-RLS-Härtung, Trigger trg_enforce_non_student_dm_privacy auf direct_messages, Funktion can_viewer_see_author_posts() & restriktive RLS-Policy media_posts_non_student_privacy, follows mit RLS, live_events, moderation_reports/logs, campus_jobs, campus_job_bookmarks, mensa_menus, mensa_menu_votes, study_buddy_profiles, study_buddy_matches, creator_view_events, feed_feedback, live_streams, live_podcast_speakers, live_stream_moderations, live_stream_unban_appeals, moderation_mail_settings, streamer_moderation_email_notifications, pg_net-Mail-Trigger, Auth-Trigger)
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
    ├── state.js                    # Globaler App-State (inkl. accountType, isVerifiedStudent, allowNonStudentContact & allowNonStudentPosts) & 4-Theme-Persistenz (pure_logic_theme)
    ├── i18n.js                     # Übersetzungen für 10 Sprachen & DOM-Übersetzungshelfer
    ├── auth.js                     # Zentrale Source of Truth für Auth-Flows: handleLogin(), submitRegistration() / handleSignup() (.ac.at & Nicht-Studierende), resetUser(), showAuthMsg(), showRegMsg(), checkAndCreateUserRecord(), handleForgotPassword(), checkPasswordRecoveryFlow(), initMainApp() & Login-Zähler-Sync
    ├── network.js                  # Online/Offline-Monitor, Banner, Fallback-Box & safeAsyncAction
    ├── main.js                     # Verschlankter Bootstrap (nutzt zentrale Auth-Logik aus auth.js), PWA-Install, Login-Zähler-Sync, Konto-Typ-Toggle im Registrierungs-Modal, Datenschutz-Sync (loadMyPrivacySettings), Tab-Navigation (inkl. #tab-points), A11y-Modals, Reconnect-Sync (inkl. flushPendingUnbanAppeals(), flushPendingFeedFeedback() & refreshStudyBuddyData()), Deep-Links, gehärtete Admin-Prüfung (is_admin) & Profil
    └── features/
        ├── account-type-i18n.js    # 10-Sprachen-Übersetzungen für Konto-Typen, Nicht-Studierenden-Registrierung & Status-Badges (Punkt 49)
        ├── avatarUpload.js         # Profilbild-Upload vom Gerät (Bucket 'avatars' + Data-URL-Fallback)
        ├── board.js                # Schwarzes Brett & Campus-Marktplatz (Offline-Cache, DM-Sprung & Staff-Badge)
        ├── calendar.js             # Event-Kalender (Monatsansicht, Uni-/Kategoriefilter, RSVP, .ics-Export)
        ├── creator-analytics.js    # Statistiken-Dashboard für Content Creators (Aufrufe über Zeit, SVG-Chart, KPIs, Top-Inhalte, CSV-Export & Offline-Cache)
        ├── creator-rewards.js      # Creator-Studio, Partner-Level, Meilensteine, Prämien-Shop & Cheers
        ├── crush.js                # Anonymes Crush-Radar, Match-Check & Blind-Date-Hinweise
        ├── dm.js                   # Direct Messaging (Konversationsliste, Ungelesen-Zähler, Lesebestätigung, Smileys, 5 Bilder, Offline-Fallback & Kontakt-Datenschutz-Prüfung/Sperr-Banner für Punkt 50)
        ├── feed.js                 # Media-Feed (For You, Discover, Following, Hashtag-Suche, Likes, Kommentare, Melde-Buttons 🚩, View-Events, direkter Folgen-Button inkl. Follow-Recht für Nicht-Studierende, Community-/Student-Badges, Staff-Badge, QR-Link, Punkt-51-Sichtbarkeitsfilter & Feedback-Widget am Feed-Ende)
        ├── feed-feedback.js        # Feedback-Widget am Ende des Feeds (feed_feedback): Anzeige nur noch nach jedem 25. Einloggen (login_count & last_feed_feedback_login_count in users), 1–5 Bewertung, Themen-Chips, optionaler Kommentar mit Moderations-Check, Offline-Queue & Sync (Punkt 45)
        ├── feed-feedback-i18n.js   # 10-Sprachen-Übersetzungen für das Feed-Feedback-Widget (feedFb*-Keys)
        ├── gdpr-export.js          # DSGVO-Datenexport (Art. 15 & 20 DSGVO: vollständige Erfassung persönlicher Profil-, Beitrags-, Chat-, Aktivitäts- & lokaler Daten als JSON & TXT-Bericht) (Punkt 42)
        ├── gdpr-export-i18n.js     # 10-Sprachen-Übersetzungen für den DSGVO-Datenexport (gdpr*-Keys)
        ├── global-chat.js          # Campus-Chat nach Hochschulen & Kanälen (Smileys, 5 Bilder, Offline-Cache, Staff-Badge)
        ├── group-chats.js          # Vorlesungs- & Studiengang-Gruppenchats (Suche, Join/Leave, Realtime, Staff-Badge)
        ├── jobs.js                 # Job- & Praktikumsbörse (Typ-/Modell-/Uni-Filter, Merkliste, Inserate, DM/Mail/Link, Offline-Cache)
        ├── lecture.js              # Hörsaal-Fokusmodus & Notizen-Export (.txt / .pdf)
        ├── live.js                 # Live-Streaming & Audio-Podcast-Integration (WebRTC Video/Audio, Modus-Umschalter, Canvas-Fallback, Geschenke, Ranking, Auto-Weiterleitung, direkter Folgen-Button, Entbannungsantrags-Button & Desktop-Overlay-Chat)
        ├── live-moderation.js      # Moderatoren-Rollenverwaltung im Live-Stream (Ernennen/Entfernen, Sync)
        ├── live-moderation-history.js # Durchsuchbare Streamer-Datenbank für Mutes, Timeouts, Bans & Entbannungsanträge (Punkte 61 & 62)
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
        ├── podcast-room.js         # Audio-Only / Podcast-Raum-Bühne (Bühne, Hand heben, Co-Sprecher-Freischaltung, Multi-Peer-Audio-WebRTC & WebAudio-Pegelring)
        ├── polls.js                # Umfragen in Beiträgen & Stories (Upload-Builder, Live-Prozentbalken)
        ├── privacy-settings.js     # Studentische Datenschutz-Steuerung im Profil (#profile-privacy-settings-box), Speicherung in users, Kontakt-Prüfung checkDirectContactPermission() (Punkt 50) & Beitrags-Sichtbarkeitsprüfung canViewAuthorPosts() / checkAuthorPostVisibility() (Punkt 51)
        ├── privacy-settings-i18n.js # 10-Sprachen-Übersetzungen für die Datenschutz-Einstellungen (privacy*-Keys für Punkt 50 & 51)
        ├── profguide.js            # Prof-Rating & Survival Guide (Summary-Stats, Filter, +15 P Review, Staff-Badge)
        ├── profile.js              # Profil-Ansicht, Story-Highlights, Staff-Badge-Status, Activity-Feed & Push-Steuerung
        ├── qr-card.js              # Dynamischer Offline-QR-Code-Generator, Campus-Visitenkarte (Link/vCard), PNG-Export & Deep-Link
        ├── quiz.js                 # Tägliches Campus-Quiz (15s-Timer, +25 P, Offline-Hinweis)
        ├── ranking.js              # Wiener Uni-Duell (Pro-Kopf fair nur für Studierende) & Top 100 Wall of Fame (inkl. Community-Badge, Offline-Cache & Staff-Badge)
        ├── staff-verification.js   # Verifizierungs-Badge-System für offizielle Hochschul-Mitarbeiter (Antrag, Admin-Prüfung, Badge-Renderer)
        ├── story-highlights.js     # Story-Highlights im Profil (story_highlights, story_highlight_items), Builder & Vollbild-Viewer
        ├── study-buddy.js          # Lernpartner-Matching-Modul (study_buddy_profiles, study_buddy_matches: Lernprofil, 0–100%-Match-Algorithmus, Filter, Anfragen/Annehmen/Ablehnen, DM-Sprung, Staff-Badges & Offline-Cache) (Punkt 41)
        └── study-buddy-i18n.js     # 10-Sprachen-Übersetzungshelfer (de, en, it, bks, tr, es, fr, pl, hu, uk) für alle studyBuddy*-Keys (getStudyBuddyLabel)
3. Detaillierte Modul- & Datei-Referenz
3.1 Root-Dateien, PWA-Layer & Edge Functions
Datei	Verantwortung & zentrale Funktionen
index.html	Definiert Header, Auth-Gate, Registrierungs-Modal (inkl. Konto-Typ-Auswahl Studierende .ac.at vs. Nicht-Studierende), Haupt-Tabs (inkl. tab-feed mit Study-Buddy-Button, tab-live, tab-points mit Study-Buddy-, DSGVO-Export-, Straf-DB- & Entbannungsantrags-Kacheln, tab-profile inkl. #profile-privacy-settings-box, DSGVO-Export-Button & Community-Option, tab-admin), #more-points-modal, Melde-Modal, Einbindung aller Feature-Module sowie Bug-Report-Flow.
style.css	CSS-Custom-Properties für alle 4 Themes (dark, light-dark, soft-light, light), Barrierefreiheit, Desktop-Sidebar-Grid, Responsive Modals, .moddb-*, .appeal-*, .study-buddy-* / .sb-*, .feed-feedback-*, .gdpr-*, .reg-account-type-* / .account-type-badge*, .privacy-* / .dm-privacy-banner, Kalender-Grid, Offline-Banner & Match-Mittwoch-Animationen.
manifest.json	PWA-Manifest für iOS/Android (PURE LOGIC • GenZ Campus, display: "standalone", orientation: "portrait", start_url: "/purelogic-campus/index.html", Icons 192x192 & 512x512).
sw.js	Service Worker (pure-logic-v2.2.8 – Cache-Bump nach Punkt 67/68 ausstehend): Pre-Caching aller statischen Assets, 10 SVG-Flaggen und aller 44 Feature-Module; Network-First-Strategie mit Cache- & Offline-Fallback.
schema.sql	PostgreSQL-Grundstruktur inkl. is_app_admin()-RLS-Härtung (Punkt 64), users-Spaltenschutztrigger & atomaren SECURITY DEFINER-RPCs (Punkt 65), trg_enforce_non_student_dm_privacy, can_viewer_see_author_posts(), follows, live_events, moderation_reports, moderation_logs, campus_jobs, mensa_menus, study_buddy_*, creator_view_events, feed_feedback, live_streams, live_podcast_speakers, live_stream_moderations, live_stream_unban_appeals, moderation_mail_settings & streamer_moderation_email_notifications.
supabase/functions/send-moderation-email/index.ts	Optionale Supabase Edge Function (Deno/TypeScript) für den E-Mail-Versand via Resend-API oder SMTP-Webhook-Relay inkl. DB-Webhook-Unterstützung & db_queue-Fallback.
setup-test-accounts.js	Node.js-Skript (Service Role) zur Validierung, Altlasten-Bereinigung (manuels@pure-logic-at), Auth-Erstellung & users-Upsert für 8 definierte Test-Accounts inkl. verifyDatabaseIntegrity().
3.2 Core-Module (js/)
Datei	Verantwortung & zentrale Funktionen
js/config.js	Initialisiert den Supabase-Client (_supabase, supabase) und bindet window._supabase.
js/state.js	Zentraler state (User, accountType, isVerifiedStudent, allowNonStudentContact, allowNonStudentPosts, Filter, Live-/WebRTC-/Leaflet-Status) und 4-Theme-Management (setThemeMode, cycleTheme, toggleTheme, pure_logic_theme).
js/i18n.js	Enthält translations für 10 Sprachen (de, en, it, bks, tr, es, fr, pl, hu, uk), stellt window.translations bereit und implementiert changeLanguage(langCode).
js/auth.js	Zentrale Auth-Logik (Punkt 66): handleLogin() (inkl. recordUserLoginForFeedFeedback()), submitRegistration() / handleSignup() (Studierende .ac.at & Nicht-Studierende), showAuthMsg(), showRegMsg(), checkAndCreateUserRecord(), handleForgotPassword(), checkPasswordRecoveryFlow(), resetUser(), initMainApp() & gehärtete Admin-Prüfung.
js/network.js	Überwacht online/offline-Events (initNetworkMonitor), steuert das globale Offline-Banner (renderOfflineBanner), zeigt Fallback-Hinweise (renderOfflineFallbackNotice), erkennt Netzwerkfehler (isNetworkError) und kapselt Async-Calls (safeAsyncAction).
js/main.js	Verschlankter App-Bootstrap ohne doppelte Auth-Logik (bezieht resetUser, handleLogin, submitRegistration, showAuthMsg & showRegMsg zentral aus js/auth.js), PWA-Install, Login-Zähler-Sync, Konto-Typ-Toggle im Registrierungs-Modal, Datenschutz-Sync (loadMyPrivacySettings), A11y-Modals & Esc-Steuerung, retryNetworkSync(), runTestProfileIntegrityCheck(), Tab-Navigation, Admin (über is_admin) & Profil.
3.3 Feature-Module (js/features/)
Datei	Verantwortung & zentrale Funktionen
account-type-i18n.js	10-Sprachen-Übersetzungshelfer (de, en, it, bks, tr, es, fr, pl, hu, uk) für Konto-Typ-Auswahl, E-Mail-Labels & Status-Badges (getAccountTypeLabel).
avatarUpload.js	Gerätespeicher-Upload für Profilbilder in Bucket avatars mit Data-URL-Fallback.
board.js	Schwarzes Brett & Marktplatz (blackboard_posts) mit Offline-Cache & DM-Sprung.
calendar.js	Campus-Event-Kalender (campus_events) mit Monatsansicht, RSVP & .ics-Export.
creator-analytics.js	Statistiken-Dashboard für Content Creators (openCreatorAnalyticsModal()), SVG-Chart, KPIs & CSV-Export.
creator-rewards.js	Creator-Studio, Partner-Level, Meilensteine, Prämien-Shop & Cheers.
crush.js	Anonymes Crush-Radar (crushes), Match-Check & Blind-Date-Hinweise.
dm.js	Direct Messaging (direct_messages) inkl. Konversationsliste, Lesebestätigung, Smileys, 5 Bildern, openDirectMessageWith & Kontakt-Datenschutz-Prüfung/Sperr-Banner (Punkt 50).
feed.js	Campus-Media-Feed (foryou, discover, following), Hashtags, Likes, Kommentare, Melde-Buttons (🚩), Folgen-Button (inkl. Follow-Recht für Studierende → Nicht-Studierende), Community-/Student-Badges, Public-Profile, Punkt-51-Sichtbarkeitsfilterung & Einbindung von appendFeedFeedbackWidget am Feed-Ende (N+1-Batch-Optimierung in Punkt 67 offen).
feed-feedback.js	Feedback-Widget am Ende des Feeds (feed_feedback): Anzeige nur noch nach jedem 25. Einloggen (FEED_FEEDBACK_LOGIN_INTERVAL = 25, gesteuert über login_count & last_feed_feedback_login_count in users), 1–5 Bewertung, Themen-Chips, optionaler Kommentar mit moderation.js-Check, Nach-oben-Button, Cooldown-Dankesansicht, Offline-Queue & flushPendingFeedFeedback() (Punkt 45).
feed-feedback-i18n.js	10-Sprachen-Übersetzungshelfer (de, en, it, bks, tr, es, fr, pl, hu, uk) für alle feedFb*-Keys (getFeedFeedbackLabel).
gdpr-export.js	DSGVO-Datenexport (openGdprExportModal(), closeGdprExportModal()): sammelt persönliche Datensätze aus Profil, Beiträgen, Highlights, Kommentaren, Follows, Chats, Campus-Tools, Moderation, Feedback & lokalem Speicher (ohne Auth-Tokens), erstellt Übersicht und lädt JSON (Art. 20 DSGVO) oder TXT-Bericht herunter (Punkt 42).
gdpr-export-i18n.js	10-Sprachen-Übersetzungshelfer (de, en, it, bks, tr, es, fr, pl, hu, uk) für alle gdpr*-Keys (getGdprExportLabel).
global-chat.js	Campus-Chat (global_messages) nach Hochschulen & Kanälen inkl. Smileys, 5 Bildern & Staff-Badge.
group-chats.js	Vorlesungs- & Studiengang-Gruppenchats (lecture_group_chats, lecture_group_messages).
jobs.js	Job- und Praktikumsbörse (campus_jobs, campus_job_bookmarks) mit Filtern, Merkliste & Offline-Cache.
lecture.js	Hörsaal-Fokusmodus & Export der Vorlesungsnotizen als .txt oder .pdf.
live.js	Live-Streaming & Audio-Podcast-Integration (WebRTC, Geschenke, Ranking, 12h-/30-Min-Limits, Auto-Weiterleitung, Sanktionen & Entbannungsantrags-Button).
live-moderation.js	Moderatoren-Verwaltung (live_stream_moderators) im Live-Stream.
live-moderation-history.js	Durchsuchbare Streamer-Moderationsdatenbank (live_stream_moderations, live_stream_unban_appeals) inkl. Entbannungsantrags-Tab, Widerruf & CSV-Export (Punkte 61 & 62).
live-moderation-i18n.js	10-Sprachen-Übersetzungshelfer für modDb*- und unbanAppeal*-Labels.
live-moderation-mail.js	Automatische E-Mail-Benachrichtigung an Streamer nach Mute/Timeout/Ban inkl. Offline-Queue (Punkt 60).
live-sanctions.js	Timeout-, Mute- & Bann-Modals, Fallnummern, Online-DB-Sync (inkl. revoked-Bereinigung), OK-Popup mit direktem Entbannungsantrags-Button & Realtime-Moderation.
live-unban-appeals.js	Entbannungsanträge (live_stream_unban_appeals) über Nachricht + Fallnummer an den Streamer inkl. Offline-Queue & Bann-Widerruf bei Annahme (Punkt 62).
match-mittwoch.js	Automatisches Mittwochs-Theme & schwebende Herzen.
mensa.js	Uni-Mensa-Speisepläne (mensa_menus, mensa_menu_votes) für 6 Wiener Mensen inkl. Voting & Offline-Cache.
moderation.js	Wort- & Leetspeak-Normalisierungsfilter gegen Hassrede, Rassismus, Mobbing & Gewalt.
moderation-i18n.js	10-Sprachen-Übersetzungen für Melde-Modal & Admin-Moderations-Log.
moderation-log.js	Melde-System (#content-report-modal) & Admin-Moderations-Log (#admin-moderation-log-section).
notifications.js	Browser-Push, Service-Worker-Notifications, In-App-Toasts & lokale Activity-Historie.
podcast-i18n.js	10-Sprachen-Übersetzungen für den Podcast-Filter & die Audio-Bühne.
podcast-room.js	Audio-Only / Podcast-Raum-Bühne (live_podcast_speakers) mit WebRTC-Audio & Pegelring.
polls.js	Umfragen in Beiträgen & Stories (campus_polls, campus_poll_votes).
privacy-settings.js	Studentische Datenschutz-Steuerung im Profil (#profile-privacy-settings-box), Speicherung in users, Kontakt-Prüfung checkDirectContactPermission() (Punkt 50) & Beitrags-Sichtbarkeit canViewAuthorPosts() / checkAuthorPostVisibility() (Punkt 51).
privacy-settings-i18n.js	10-Sprachen-Übersetzungshelfer (de, en, it, bks, tr, es, fr, pl, hu, uk) für alle privacy*-Keys (getPrivacyLabel).
profguide.js	Prof-Rating & Survival Guide (prof_reviews) inkl. +15 P Review.
profile.js	Profil-Ansicht, Story-Highlights, Staff-Badge-Status, Activity-Feed & Push-Steuerung.
qr-card.js	Dynamischer Offline-QR-Code-Generator (ISO/IEC 18004), Campus-Visitenkarte & PNG-Export.
quiz.js	Tägliches Campus-Quiz (15s-Countdown, +25 P).
ranking.js	Wiener Uni-Duell (Pro-Kopf fair nur für Studierende) & Wall of Fame (Top 100 inkl. Community-Badge).
staff-verification.js	Verifizierungs-Badge-System für offizielle Hochschul-Mitarbeiter (staff_verification_requests).
story-highlights.js	Story-Highlights im Profil (story_highlights, story_highlight_items), Builder & Vollbild-Viewer.
study-buddy.js	Lernpartner-Matching-Modul (study_buddy_profiles, study_buddy_matches): Lernprofil-Editor, 0–100%-Matching-Score nach Uni/Fächern/Studiengang/Lernstil/Zeitfenster, Filter, Anfragen/Annehmen/Ablehnen, DM-Sprung, Staff-Badges & Offline-Cache (Punkt 41).
study-buddy-i18n.js	10-Sprachen-Übersetzungshelfer (de, en, it, bks, tr, es, fr, pl, hu, uk) für alle studyBuddy*-Keys (getStudyBuddyLabel).
4. Datenmodell (Supabase Tabellen, Storage & Realtime)
4.1 Datenbank-Tabellen
Nutzer & Social Graph: users (inkl. is_admin, account_type, is_verified_student, allow_non_student_contact, allow_non_student_posts, login_count, last_feed_feedback_login_count & Staff-Verifizierungsspalten), follows (inkl. RLS), user_follows, crushes, notifications, staff_verification_requests
Feed, Stories & Analytics: media_posts (inkl. restriktiver Sichtbarkeits-Policy media_posts_non_student_privacy), comments, campus_polls, campus_poll_votes, campus_drops, story_highlights, story_highlight_items, creator_view_events, feed_feedback
Kommunikation & Gruppen: global_messages, direct_messages (inkl. Trigger trg_enforce_non_student_dm_privacy), lecture_group_chats, lecture_group_messages
Campus-Tools & Matching: blackboard_posts, campus_events, campus_jobs, campus_job_bookmarks, mensa_menus, mensa_menu_votes, study_buddy_profiles, study_buddy_matches, prof_reviews, bug_reports
Live-Streaming & Creator-System: live_streams (inkl. stream_mode, podcast_topic), live_podcast_speakers, live_chat_messages, channel_subscriptions, live_stream_moderations, live_stream_moderators, live_stream_unban_appeals, moderation_mail_settings, streamer_moderation_email_notifications, creator_milestone_claims, creator_reward_redemptions
Moderation, Sicherheit & Schema-Basis (schema.sql): users, follows, live_events, moderation_reports, moderation_logs, campus_jobs, campus_job_bookmarks, mensa_menus, mensa_menu_votes, study_buddy_profiles, study_buddy_matches, creator_view_events, feed_feedback, live_streams, live_podcast_speakers, live_stream_moderations, live_stream_unban_appeals, moderation_mail_settings, streamer_moderation_email_notifications + is_app_admin(), Spaltenschutz-Trigger & atomare RPCs, Trigger on_auth_user_created, trg_enforce_non_student_dm_privacy, trg_enqueue_streamer_moderation_email, trg_protect_sent_moderation_mail + Funktion can_viewer_see_author_posts()
4.2 Storage Buckets
avatars: Profilbilder (vom Gerät hochgeladen)
campus_media: Feed-Videos und -Bilder (auf max. 1080px skaliert) sowie Story-Highlight-Medien (highlights/)
media: Chat-Bildanhänge (campus-chat/, dm-chat/) und Bug-Report-Screenshots (bug-reports/)
5. Master-To-Do-Liste (Abgeglichener Gesamtstand)
✅ Erledigte Punkte (66 / 68)
Auth, Sicherheit & Basis: Punkt 1 (.ac.at-Verifizierung), Punkt 2 (Passwort-Recovery), Punkt 8 (Auto-Logout & Cache-Clear), Punkt 9 (Session-Persistenz), Punkt 12 (Rassismus-/Beleidigungsfilter), Punkt 21 (DB-Integritätsprüfung für Test-Profile), Punkt 35 (Verifizierungs-Badge-System für offizielle Hochschul-Mitarbeiter), Punkt 36 (Moderations-Log für gemeldete Beiträge und Kommentare), Punkt 49 (Registrierung für Nicht-Studierende mit normaler E-Mail-Adresse inkl. Follow-Recht für Studierende & Community-Badge), Punkt 50 (Datenschutz-Einstellung bei Studierenden: Kontaktaufnahme durch Nicht-Studierende erlauben/blockieren inkl. DM-Sperr-Banner & DB-Trigger), Punkt 51 (Datenschutz-Einstellung bei Studierenden: Ausspielung studentischer Beiträge an Nicht-Studierende erlauben/blockieren inkl. Profil-Schalter, Feed-/Profil-Filterung & restriktiver RLS-Policy), Punkt 64 (Sicherheit – Admin-Prüfung auf explizite is_admin-Flags bzw. is_app_admin() gehärtet), Punkt 65 (Sicherheit – users-Spaltenschutztrigger & atomare SECURITY DEFINER-RPCs für sensible Felder/Zähler), Punkt 66 (Wartbarkeit – Auth-Konsolidierung zwischen js/auth.js und js/main.js als Single Source of Truth).
Feed, Profil & Social: Punkt 3 (Hashtag-Verlinkung & Feed-Suche), Punkt 4 (Share-Funktion), Punkt 5 (Profil bearbeiten & Avatar-Upload), Punkt 14 (Follow-System), Punkt 16 (Push-Benachrichtigungen), Punkt 17 (Autoplay beim Scrollen), Punkt 27 (Lokale Benachrichtigungs-Historie), Punkt 28 (Autor-Avatar & Name klickbar), Punkt 29 (Views, Likes & Kommentare), Punkt 30 („For You“-Engagement-Algorithmus), Punkt 33 (Umfragen in Beiträgen & Stories), Punkt 34 (Story-Highlight-Funktion im Profil), Punkt 38 (Dynamischer QR-Code-Generator für Visitenkarten im Campus-Profil), Punkt 42 (Export-Funktion für persönliche Profildaten / DSGVO-Konformität als JSON & TXT-Bericht), Punkt 43 (Statistiken-Dashboard für Content Creators: Aufrufe über Zeit, Reichweite, Engagement & CSV-Export), Punkt 45 (Feedback-Widget am Ende des Feeds – Anzeige nach jedem 25. Einloggen inkl. Themen-Chips, Offline-Queue & 10-Sprachen-Support), Punkt 47 (Folgen-Button direkt an Beiträgen, Live-Streams und Profilen ohne Suchen erreichbar).
Kommunikation & Campus-Features: Punkt 6 (Campus-Ranking / Bestenliste), Punkt 7 (Flash-Drops), Punkt 10 (Uni-Duell & Match-Mittwoch), Punkt 11 (Fehler-melden-Tool mit Screenshot & +5 P), Punkt 13 (Crush-Radar & mobiles Prof-Rating), Punkt 15 (Campus-Quiz & Schwarzes Brett), Punkt 20 (Admin-Dashboard & GPS-Karte), Punkt 26 (Integrierter Event-Kalender mit RSVP & .ics), Punkt 31 (Direct Messaging inkl. Lesebestätigung, Smileys & 5 Bildern), Punkt 32 (Gruppenchats für Vorlesungen & Studiengänge), Punkt 39 (Job- und Praktikumsbörse für Studierende), Punkt 40 (Uni-Mensa-Speiseplan-Integration), Punkt 41 (Lernpartner-Matching-Modul / Study Buddy Finder).
UI, Performance, A11y & PWA: Punkt 22 (Performance & Service-Worker-Cache), Punkt 23 (Fehlerhandling & Offline-Fallback über network.js & sw.js), Punkt 24 (A11y & Kontrastprüfungen), Punkt 25 (4-Theme-Umschalter & Persistenz), Punkt 46 (PWA Manifest & App-Icons 192x192 / 512x512), Punkt 48 (Dropdown-Menüs bei Punkten und Profil durch eigene, direkte Seiten #tab-points und #tab-profile ersetzt).
Live-Streaming, Moderation & Creator: Punkt 18 (WebRTC-Übertragung & Canvas-Fallback), Punkt 19 (Live-Zuschauerzähler, Geschenke & Sounds), Punkt 37 (30-Min-Inaktivitäts-Timeout & 12h-Streamlimit), Punkt 44 (Audio-Only / Podcast-Raum im Live-Bereich inkl. Bühne, Hand heben, Co-Sprecher-Audio & Echtzeit-Pegelring), Punkt 52 (Creator-Vergütungssystem: Partner-Level, Meilensteine, Prämien-Shop & Cheers), Punkt 53 (Monatliches Streamer-Ranking), Punkt 54 (Auto-Weiterleitung bei Stream-Ende), Punkt 55 (Streamer-Timeout 10/30/60 Min.), Punkt 56 (Großes OK-Bestätigungs-Popup bei Timeout/Ban), Punkt 57 (Streamer-Bann 1/3/6 Monate oder permanent mit Fallnummer), Punkt 58 (Chat-Mute 10/30/60 Min.), Punkt 59 (Moderatoren-Rolle im Live-Stream), Punkt 60 (Automatische E-Mail-Benachrichtigung an die hinterlegte E-Mail des Streamers nach jeder Moderations-/Strafaktion), Punkt 61 (Durchsuchbare Datenbank / Übersicht für Streamer mit Gründen für Mutes, Timeouts und Bans inkl. Fallnummern, Widerruf, Mail-Status & CSV-Export), Punkt 62 (Entbannungsantrag für gebannte Zuschauer über Nachricht + Fallnummer an den Streamer inkl. Genehmigung/Ablehnung in der Streamer-Straf-DB), Punkt 63 (Web-Live-Vorschaubild & mobiles Top-Overlay ohne Überlappung).
❌ Noch fehlende Punkte (2 / 68) — Offene To-Dos
Punkt 67 (Performance – Feed-N+1-Queries beseitigen): Kommentar-Counts und User-Lookups (Kommentare & Likes) in js/features/feed.js gebündelt per Batch-Abfrage statt in Einzelschleifen laden (anschließend Cache-Version in sw.js hochzählen).
Punkt 68 (Qualitätssicherung – Konsistenz- & Cache-Checks): Leichtgewichtige Prüfskripte für Modul-Syntax, sw.js-Pre-Cache-Vollständigkeit und zentrale IDs/Exports etablieren.