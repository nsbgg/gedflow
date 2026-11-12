export type AccountEmailKind = 'verification' | 'password-reset';

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]!));

/** Inline styles and presentation tables keep the homepage theme usable in mail clients. */
export function renderAccountEmail(kind: AccountEmailKind, name: string | undefined, url: string) {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Invalid authentication link.');
  const action = kind === 'verification' ? 'Verify your email address' : 'Reset your password';
  const explanation = kind === 'verification'
    ? 'Confirm this email address for your GedFlow account, where your family story takes shape.'
    : 'Choose a new password to get back to your family story in GedFlow.';
  const expiry = kind === 'verification'
    ? 'This link expires in one hour.'
    : 'This link expires in one hour and can only be used once.';
  const reassurance = kind === 'verification'
    ? 'If you did not request this email, you can safely ignore it.'
    : 'If you did not request a password reset, you can safely ignore this email. Your password will stay the same.';
  const greeting = name ? `Hello ${name},` : 'Hello,';
  const safeUrl = escapeHtml(url);
  const text = `GedFlow\nFamily history, drawn together.\n\n${greeting}\n\n${explanation}\n\n${action}:\n${url}\n\n${expiry}\n\n${reassurance}`;
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>${action} - GedFlow</title>
</head>
<body style="margin:0;padding:0;width:100%;background-color:#151715;color:#f2f4f0;font-family:Inter,Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${explanation} ${expiry}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#151715" style="width:100%;background-color:#151715;">
    <tr><td align="center" style="padding:32px 16px;">
      <!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;">
        <tr><td style="padding:0 0 28px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td width="34" style="width:34px;vertical-align:middle;"><img src="cid:${emailLogo.cid}" width="34" height="54" alt="GedFlow logo" style="display:block;width:34px;height:54px;border:0;"></td>
            <td style="padding-left:14px;vertical-align:middle;"><p style="margin:0;color:#f2f4f0;font-size:26px;font-weight:700;letter-spacing:-1px;line-height:1.2;">GedFlow</p></td>
          </tr></table>
          <p style="margin:8px 0 0;color:#b7beb7;font-size:13px;line-height:1.5;">Family history, drawn together.</p>
        </td></tr>
        <tr><td bgcolor="#1e221f" style="padding:28px 24px;background-color:#1e221f;border:1px solid #3a423b;border-radius:8px;">
          <h1 style="margin:0 0 24px;color:#f2f4f0;font-size:30px;font-weight:600;letter-spacing:-1px;line-height:1.2;">${action}</h1>
          <p style="margin:0 0 12px;color:#f2f4f0;font-size:15px;line-height:1.7;">${escapeHtml(greeting)}</p>
          <p style="margin:0 0 24px;color:#b7beb7;font-size:15px;line-height:1.7;">${explanation}</p>
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td bgcolor="#a8d46f" style="background-color:#a8d46f;border-radius:5px;text-align:center;mso-padding-alt:16px 20px;">
              <a href="${safeUrl}" style="display:inline-block;padding:16px 20px;border:1px solid #a8d46f;border-radius:5px;color:#171c14;font-size:15px;font-weight:700;line-height:1.35;text-decoration:none;">${action}</a>
            </td>
          </tr></table>
          <p style="margin:16px 0 0;color:#b7beb7;font-size:13px;line-height:1.6;">${expiry}</p>
          <p style="margin:28px 0 10px;padding-top:24px;border-top:1px solid #3a423b;color:#b7beb7;font-size:13px;line-height:1.6;">Button not working? Copy this link into your browser:</p>
          <p style="margin:0;font-size:12px;line-height:1.7;word-break:break-all;overflow-wrap:anywhere;"><a href="${safeUrl}" style="color:#a8d46f;text-decoration:underline;word-break:break-all;overflow-wrap:anywhere;">${safeUrl}</a></p>
        </td></tr>
        <tr><td style="padding:24px 0 0;">
          <p style="margin:0;color:#b7beb7;font-size:13px;line-height:1.7;">${reassurance}</p>
          <p style="margin:16px 0 0;color:#b7beb7;font-size:12px;line-height:1.6;">Sent by GedFlow for your account.</p>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;
  return { subject: `${action} - GedFlow`, text, html, attachments: [{ ...emailLogo }] };
}
import { emailLogo } from './email-logo';

