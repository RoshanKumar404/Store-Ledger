import { FastifyInstance } from 'fastify';

/**
 * Privacy Policy and Account Deletion HTML Routes (§BE-19)
 *
 * Provides public, accessible HTML pages required for Google Play Data Safety disclosures:
 * 1. GET /privacy - Complete privacy policy disclosing personal data, collection purposes, security, and retention
 * 2. GET /deletion - Account deletion instructions specifying in-app flow and direct contact email
 * Acceptance Rule: Zero emojis, responsive semantic HTML, valid HTTPS headers.
 */
export async function privacyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/privacy', async (_request, reply) => {
    reply.type('text/html');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Privacy Policy - Kirana Ledger</title>
  <style>
    :root {
      --primary: #1F7A4D;
      --primary-dark: #166534;
      --bg: #F8FAFC;
      --surface: #FFFFFF;
      --text: #0F172A;
      --text-muted: #475569;
      --border: #E2E8F0;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background-color: var(--bg);
      color: var(--text);
      line-height: 1.6;
      padding: 32px 16px;
    }
    .container {
      max-width: 800px;
      margin: 0 auto;
      background: var(--surface);
      border-radius: 12px;
      padding: 40px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);
      border: 1px solid var(--border);
    }
    .header {
      border-bottom: 2px solid var(--primary);
      padding-bottom: 20px;
      margin-bottom: 30px;
    }
    h1 {
      color: var(--primary);
      font-size: 28px;
      font-weight: 800;
      margin-bottom: 6px;
    }
    .meta {
      color: var(--text-muted);
      font-size: 14px;
    }
    h2 {
      font-size: 18px;
      font-weight: 700;
      color: var(--text);
      margin-top: 28px;
      margin-bottom: 12px;
    }
    p, ul {
      color: var(--text-muted);
      font-size: 15px;
      margin-bottom: 16px;
    }
    ul {
      padding-left: 24px;
    }
    li {
      margin-bottom: 8px;
    }
    .highlight-box {
      background: #F0FDF4;
      border: 1px solid #BBF7D0;
      border-radius: 8px;
      padding: 16px 20px;
      margin: 20px 0;
    }
    .highlight-box p {
      color: var(--primary-dark);
      font-weight: 500;
      margin: 0;
    }
    a {
      color: var(--primary);
      text-decoration: underline;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>Kirana Ledger Privacy Policy</h1>
      <div class="meta">Effective Date: October 17, 2026 | Last Updated: October 19, 2026</div>
    </div>

    <div class="highlight-box">
      <p>Kirana Ledger is an offline-first bookkeeping application engineered specifically for Indian retail merchants. We do not sell user data or monetize personal records.</p>
    </div>

    <h2>1. Information We Collect</h2>
    <p>To provide offline bookkeeping, multi-device synchronization, and ledger accounting, we collect the following data:</p>
    <ul>
      <li><strong>Shop Owner Account Information:</strong> Email address and cryptographically hashed password (using Argon2id).</li>
      <li><strong>Store Identification:</strong> Shop business name and designated operating currency (Paise / INR).</li>
      <li><strong>Catalog & Inventory Records:</strong> Product names, unit types (pieces, kilograms, liters), retail prices, barcode identifiers, and physical stock counts.</li>
      <li><strong>Sales & Transaction Data:</strong> Transaction timestamps, itemized product lines, billing totals, and payment modes (Cash, UPI, Credit).</li>
      <li><strong>Customer Ledger (Udhaar Khata):</strong> Customer names, customer contact phone numbers, debt records, and payment reconciliation history.</li>
    </ul>

    <h2>2. Purposes of Data Processing</h2>
    <p>Collected information is used strictly for core service delivery:</p>
    <ul>
      <li>Maintaining accurate, double-entry financial ledger records for customer credit (Udhaar).</li>
      <li>Performing conflict-free synchronization between mobile point-of-sale devices and the secure cloud database.</li>
      <li>Calculating daily retail metrics, revenue summaries, and low-inventory reorder alerts.</li>
      <li>Preventing fraud, unauthorized account takeover, and automated brute-force attacks via rate-limiting semaphores.</li>
    </ul>

    <h2>3. Data Storage, Security & Cryptography</h2>
    <p>All sensitive information is secured through multiple defense-in-depth safeguards:</p>
    <ul>
      <li><strong>Encryption in Transit:</strong> All client-server communication requires HTTPS / TLS 1.3 with strict protocol version checks.</li>
      <li><strong>Secure Storage on Device:</strong> Session tokens are held in Android Keystore / iOS Keychain (expo-secure-store). Local SQLite database utilizes Write-Ahead Logging (WAL) and scoped app isolation.</li>
      <li><strong>Token Rotation:</strong> Short-lived 15-minute JWT tokens paired with 256-bit high-entropy refresh tokens with immediate replay revocation upon reuse outside the 10-second grace window.</li>
      <li><strong>Zero Plaintext Passwords:</strong> Passwords are never stored in plaintext and are salted and hashed using memory-hard Argon2id.</li>
    </ul>

    <h2>4. Data Retention & Cleanup (§BE-14)</h2>
    <p>Store transaction records, inventory history, and customer accounts are retained as long as your shop account remains active. Processed synchronization logs older than 90 days are automatically purged by scheduled retention cleanup jobs.</p>

    <h2>5. Account & Data Deletion Rights (§BE-06)</h2>
    <p>You have the absolute right to permanently delete your shop, all customer data, and all transaction records at any time. Refer to our <a href="/deletion">Account Deletion Instructions</a> for detailed steps.</p>

    <h2>6. Contact Us</h2>
    <p>For inquiries regarding privacy, data disclosures, or manual deletion requests, contact our compliance team at: <a href="mailto:privacy@kiranaledger.in">privacy@kiranaledger.in</a>.</p>
  </div>
</body>
</html>`;
  });

  app.get('/deletion', async (_request, reply) => {
    reply.type('text/html');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Account Deletion - Kirana Ledger</title>
  <style>
    :root {
      --primary: #1F7A4D;
      --danger: #DC2626;
      --danger-bg: #FEF2F2;
      --danger-border: #FECACA;
      --bg: #F8FAFC;
      --surface: #FFFFFF;
      --text: #0F172A;
      --text-muted: #475569;
      --border: #E2E8F0;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background-color: var(--bg);
      color: var(--text);
      line-height: 1.6;
      padding: 32px 16px;
    }
    .container {
      max-width: 800px;
      margin: 0 auto;
      background: var(--surface);
      border-radius: 12px;
      padding: 40px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);
      border: 1px solid var(--border);
    }
    .header {
      border-bottom: 2px solid var(--danger);
      padding-bottom: 20px;
      margin-bottom: 30px;
    }
    h1 {
      color: var(--danger);
      font-size: 26px;
      font-weight: 800;
      margin-bottom: 6px;
    }
    .meta {
      color: var(--text-muted);
      font-size: 14px;
    }
    h2 {
      font-size: 18px;
      font-weight: 700;
      color: var(--text);
      margin-top: 26px;
      margin-bottom: 12px;
    }
    p, ol, ul {
      color: var(--text-muted);
      font-size: 15px;
      margin-bottom: 16px;
    }
    ol, ul {
      padding-left: 24px;
    }
    li {
      margin-bottom: 10px;
    }
    .warning-box {
      background: var(--danger-bg);
      border: 1px solid var(--danger-border);
      border-radius: 8px;
      padding: 16px 20px;
      margin: 20px 0;
    }
    .warning-box p {
      color: var(--danger);
      font-weight: 600;
      margin: 0;
    }
    .step-num {
      font-weight: 700;
      color: var(--text);
    }
    a {
      color: var(--primary);
      text-decoration: underline;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>Kirana Ledger Account & Data Deletion</h1>
      <div class="meta">Compliance with Google Play Data Safety & GDPR Standards</div>
    </div>

    <div class="warning-box">
      <p>Account deletion is permanent and irreversible. Once executed, all shop records, sales history, customer khata balances, and local cache will be permanently wiped.</p>
    </div>

    <h2>Method 1: In-App Immediate Deletion (Recommended)</h2>
    <p>Shop owners can delete their entire account directly inside the Kirana Ledger mobile app:</p>
    <ol>
      <li><span class="step-num">Step 1:</span> Launch the Kirana Ledger application on your mobile device.</li>
      <li><span class="step-num">Step 2:</span> Tap your shop avatar in the top-left corner of the Today screen to open <strong>Settings</strong>.</li>
      <li><span class="step-num">Step 3:</span> Scroll to the bottom and select <strong>Delete Account & Data / खाता हटाएं</strong>.</li>
      <li><span class="step-num">Step 4:</span> Enter your account password to confirm ownership and authorize deletion.</li>
      <li><span class="step-num">Step 5:</span> Tap <strong>Delete Permanently</strong>.</li>
    </ol>
    <p>Upon confirmation, our backend executes an atomic cascade deletion across all relational tables, purges all stored tokens, and wipes the local SQLite database from your device.</p>

    <h2>Method 2: Deletion Request via Email</h2>
    <p>If you no longer have access to the mobile application or your device, you may request account deletion by contacting our technical team:</p>
    <ul>
      <li>Send an email to: <a href="mailto:support@kiranaledger.in">support@kiranaledger.in</a></li>
      <li>Subject: <strong>Account Deletion Request - [Your Registered Email]</strong></li>
      <li>Provide your registered shop email and shop name for identity verification.</li>
    </ul>
    <p>Upon verification, all account records, customer balances, product inventories, and sales receipts will be permanently purged from all production servers within 48 hours.</p>

    <h2>What Data Is Deleted</h2>
    <ul>
      <li>Shop profile and owner authentication credentials.</li>
      <li>Entire customer directory, phone contacts, and Udhaar credit balances.</li>
      <li>All historical sales transactions, line items, and payment logs.</li>
      <li>Stock movement history, restock records, and inventory audits.</li>
      <li>All device synchronization cursors and outbox queue items.</li>
    </ul>

    <h2>Return to Policies</h2>
    <p>View our full disclosures on data collection and security: <a href="/privacy">Kirana Ledger Privacy Policy</a>.</p>
  </div>
</body>
</html>`;
  });
}
