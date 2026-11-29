// ============================================================================
// PURE LOGIC • Test-Accounts Automatisierungs- & Bereinigungs-Skript (Vollständig)
// ============================================================================
import { createClient } from '@supabase/supabase-js';

// Trage hier deine Supabase Credentials ein (oder setze SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY als Umgebungsvariablen)
const SUPABASE_URL = process.env.SUPABASE_URL || 'DEINE_SUPABASE_URL';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'DEIN_SUPABASE_SERVICE_ROLE_KEY';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const testAccounts = [
    { email: 'schelli@pure-logic.at', password: 'Tenschi2026', username: 'schelli' },
    { email: 'benschi@purelogic.at', password: 'Emma2026', username: 'benschi' },
    { email: 'steffi@pure-logic.at', password: 'Liebe2026', username: 'steffi' },
    { email: 'daniboy@pure-logic.de', password: 'Minecraft2026', username: 'daniboy' },
    { email: 'lesterhr@pure-logic.at', password: 'Hund2026', username: 'lesterhr' },
    { email: 'manuels@pure-logic.at', password: 'gras2026', username: 'manuels' },
    { email: 'wolfi@purelogic.at', password: 'kreatur2026', username: 'wolfi' },
    { email: 'josolo@pure-logic.at', password: 'Koch2026', username: 'josolo' }
];

// Bekannte fehlerhafte Test-Einträge aus früheren Läufen, die bereinigt werden sollen
const legacyMalformedEmails = ['manuels@pure-logic-at'];

function validateTestAccountsList(accounts) {
    const errors = [];
    const seenEmails = new Set();
    const seenUsernames = new Set();

    for (const acc of accounts) {
        const email = String(acc.email || '').trim().toLowerCase();
        const username = String(acc.username || '').trim().toLowerCase();
        const password = String(acc.password || '');

        if (!EMAIL_REGEX.test(email)) {
            errors.push(`Ungültige E-Mail-Adresse: "${acc.email}"`);
        } else if (seenEmails.has(email)) {
            errors.push(`Doppelte E-Mail in testAccounts: "${email}"`);
        } else {
            seenEmails.add(email);
        }

        if (!username) {
            errors.push(`Fehlender Benutzername bei "${email}"`);
        } else if (seenUsernames.has(username)) {
            errors.push(`Doppelter Benutzername in testAccounts: "${username}"`);
        } else {
            seenUsernames.add(username);
        }

        if (password.length < 6) {
            errors.push(`Passwort zu kurz für "${email}" (min. 6 Zeichen)`);
        }
    }

    return errors;
}

async function cleanupLegacyTestRecords(supabase) {
    for (const badEmail of legacyMalformedEmails) {
        const { error: deleteUserErr } = await supabase
            .from('users')
            .delete()
            .eq('email', badEmail);

        if (deleteUserErr) {
            console.warn(`⚠️ Bereinigungshinweis für ${badEmail}:`, deleteUserErr.message);
        } else {
            console.log(`🧹 Altlast geprüft/bereinigt in users: ${badEmail}`);
        }
    }
}

async function verifyDatabaseIntegrity(supabase) {
    const { data: users, error } = await supabase
        .from('users')
        .select('id, email, username, full_name, university, logic_score, is_verified_student');

    if (error) {
        console.error('❌ Integritätsprüfung fehlgeschlagen:', error.message);
        return;
    }

    const list = Array.isArray(users) ? users : [];
    const issues = [];
    const seenEmails = new Set();
    const seenUsernames = new Set();

    for (const u of list) {
        const label = u.email || u.username || u.id || 'Unbekanntes Profil';
        const emailNorm = String(u.email || '').trim().toLowerCase();
        const userNorm = String(u.username || '').trim().toLowerCase();

        if (!emailNorm || !EMAIL_REGEX.test(emailNorm)) {
            issues.push(`${label}: Ungültige oder fehlende E-Mail-Adresse`);
        } else if (seenEmails.has(emailNorm)) {
            issues.push(`${label}: Doppelte E-Mail-Adresse`);
        } else {
            seenEmails.add(emailNorm);
        }

        if (!userNorm) {
            issues.push(`${label}: Benutzername fehlt`);
        } else if (seenUsernames.has(userNorm)) {
            issues.push(`${label}: Doppelter Benutzername (${u.username})`);
        } else {
            seenUsernames.add(userNorm);
        }

        if (!u.full_name || !String(u.full_name).trim()) {
            issues.push(`${label}: Vollständiger Name fehlt`);
        }

        if (!u.university || !String(u.university).trim()) {
            issues.push(`${label}: Universität fehlt`);
        }

        if (typeof u.logic_score !== 'number' || Number.isNaN(u.logic_score)) {
            issues.push(`${label}: logic_score ist ungültig oder leer`);
        }
    }

    console.log(`\n🔎 Datenbank-Integritätsprüfung abgeschlossen (${list.length} Profile geprüft):`);
    if (issues.length === 0) {
        console.log('✅ 0 Integritätsprobleme gefunden.');
    } else {
        console.warn(`⚠️ ${issues.length} Problem(e) gefunden:`);
        issues.forEach((issue) => console.warn('  - ' + issue));
    }
}

async function seedTestAccounts() {
    if (
        !SUPABASE_URL ||
        SUPABASE_URL.includes('DEINE_SUPABASE_URL') ||
        !SUPABASE_SERVICE_ROLE_KEY ||
        SUPABASE_SERVICE_ROLE_KEY.includes('DEIN_SUPABASE_SERVICE_ROLE_KEY')
    ) {
        console.error('❌ Bitte trage zuerst SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY ein (oder nutze Umgebungsvariablen).');
        return;
    }

    const validationErrors = validateTestAccountsList(testAccounts);
    if (validationErrors.length > 0) {
        console.error('❌ Abbruch: Test-Account-Liste enthält Fehler:');
        validationErrors.forEach((err) => console.error('  - ' + err));
        return;
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false }
    });

    console.log('🚀 Starte das automatische Anlegen & Bereinigen der Test-Accounts...');
    await cleanupLegacyTestRecords(supabase);

    for (const rawAcc of testAccounts) {
        const acc = {
            email: rawAcc.email.trim().toLowerCase(),
            password: rawAcc.password,
            username: rawAcc.username.trim().toLowerCase()
        };

        try {
            console.log(`Verarbeite Account: ${acc.email}...`);

            // 1. In Supabase Auth anlegen (falls noch nicht vorhanden)
            const { error: authError } = await supabase.auth.admin.createUser({
                email: acc.email,
                password: acc.password,
                email_confirm: true
            });

            if (authError && !authError.message.toLowerCase().includes('already')) {
                console.warn(`Auth-Hinweis für ${acc.email}:`, authError.message);
            } else {
                console.log(`✅ Auth-User bereit: ${acc.email}`);
            }

            // 2. Automatische Erkennung ob .ac.at Student
            const isVerifiedStudent = acc.email.endsWith('.ac.at');

            // 3. In der 'users' Tabelle upserten
            const { error: dbError } = await supabase
                .from('users')
                .upsert([
                    {
                        email: acc.email,
                        username: acc.username,
                        full_name: acc.username.charAt(0).toUpperCase() + acc.username.slice(1),
                        university: acc.email.includes('pure-logic.at') || acc.email.includes('purelogic.at')
                            ? 'Universität Wien'
                            : 'Auslands-Uni',
                        logic_score: 100,
                        is_verified_student: isVerifiedStudent,
                        created_at: new Date().toISOString()
                    }
                ], { onConflict: 'email' });

            if (dbError) {
                console.error(`❌ DB-Fehler bei ${acc.email}:`, dbError.message);
            } else {
                console.log(`✅ Tabelleneintrag erfolgreich (Verifiziert: ${isVerifiedStudent})\n`);
            }

        } catch (err) {
            console.error(`Unerwarteter Fehler bei ${acc.email}:`, err);
        }
    }

    await verifyDatabaseIntegrity(supabase);
    console.log('🎉 Alle Test-Accounts wurden erfolgreich eingerichtet und geprüft!');
}

seedTestAccounts();