"""Builds Pneuma's Supabase Auth email templates (one shared layout, six messages).

Run:  python3 supabase/templates/build.py
Then paste each .html into Supabase > Authentication > Emails (subjects are in subjects.json).
Variables like {{ .ConfirmationURL }} are filled in by Supabase when it sends the email.
"""
import json, os

HERE = os.path.dirname(os.path.abspath(__file__))

# Brand (site/index.html): paper #f5f2ea, ink #15130f, rule #d9d2c2, muted #7a7466, the πa projector-frame mark,
# Newsreader headings, Inter Tight text, ink buttons with square corners. The wordmark is a PNG (most email apps
# don't show SVG), rendered from the site's mark and served by the site: public/media/pneuma-wordmark.png.
SANS = "'Inter Tight',Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
SERIF = "Newsreader,Georgia,'Times New Roman',serif"
MONO = "'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace"
WORDMARK = "https://pneuma.twelvesixeight.com/media/pneuma-wordmark.png"

LAYOUT = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>{subject}</title>
</head>
<body style="margin:0;padding:0;background:#f5f2ea;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">{preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f5f2ea;">
  <tr><td align="center" style="padding:36px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
      <tr><td style="padding:0 0 18px;">
        <a href="{{{{ .SiteURL }}}}" style="text-decoration:none;"><img src="https://pneuma.twelvesixeight.com/media/pneuma-wordmark.png" width="123" height="25" alt="Pneuma" style="display:block;border:0;outline:none;font:700 20px/1 'Inter Tight',Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#15130f;"></a>
      </td></tr>
      <tr><td style="background:#fffdf8;border:1px solid #15130f;padding:34px 32px 30px;">
        <h1 style="margin:0 0 12px;font:400 30px/1.1 Newsreader,Georgia,'Times New Roman',serif;color:#15130f;letter-spacing:-0.02em;">{heading}</h1>
        <p style="margin:0 0 24px;font:400 16px/1.55 'Inter Tight',Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#3d3930;">{intro}</p>
{action}
        <p style="margin:26px 0 0;padding-top:16px;border-top:1px solid #d9d2c2;font:400 13px/1.55 'Inter Tight',Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#7a7466;">{note}</p>
      </td></tr>
      <tr><td style="padding:18px 0 0;font:400 12px/1.6 'Inter Tight',Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#7a7466;">
        The verse is up before the pastor finishes saying it.<br>
        <a href="{{{{ .SiteURL }}}}" style="color:#7a7466;">pneuma.twelvesixeight.com</a>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>
"""

BUTTON = """        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td style="background:#15130f;">
            <a href="{{{{ .ConfirmationURL }}}}" style="display:inline-block;padding:14px 22px;font:500 15px/1 'Inter Tight',Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f5f2ea;text-decoration:none;">{label} &rarr;</a>
          </td>
        </tr></table>
        <p style="margin:18px 0 0;font:400 12px/1.55 'Inter Tight',Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#7a7466;">Button not working? Paste this link into your browser:<br>
          <a href="{{{{ .ConfirmationURL }}}}" style="color:#0d99ff;word-break:break-all;">{{{{ .ConfirmationURL }}}}</a></p>"""

CODE = """        <div style="display:inline-block;padding:14px 20px;background:#ece7db;border:1px solid #c7bfac;font:500 30px/1 'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace;letter-spacing:0.22em;color:#15130f;">{{ .Token }}</div>"""

# The console's sign-in (public/js/account.js) is passwordless: it emails a link and a 6-digit code, and people
# may type the code instead of clicking. Sign-up and sign-in emails carry both.
OR = """
        <p style="margin:22px 0 12px;font:400 13px/1.55 'Inter Tight',Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#7a7466;">Or click to sign in on this device:</p>
"""
code_and_button = lambda label: CODE + OR + BUTTON.format(label=label)

TEMPLATES = {
    "confirm-signup": dict(
        subject="Your Pneuma sign-in code",
        preheader="Your code to finish signing up for Pneuma.",
        heading="Welcome to Pneuma",
        intro="Type this code in the console to confirm your email. Then name your church and you&rsquo;re in.",
        action=code_and_button("Confirm and sign in"),
        note="Didn&rsquo;t sign up? You can ignore this email; no account is made without the code or the click.",
    ),
    "invite-user": dict(
        subject="You've been invited to Pneuma",
        preheader="Your church has invited you to run scripture on the screens.",
        heading="You&rsquo;re invited",
        intro="You&rsquo;ve been invited to help run Pneuma, putting scripture on the screens as it&rsquo;s preached. Accept to set up your account.",
        action=BUTTON.format(label="Accept invite"),
        note="Weren&rsquo;t expecting this? You can ignore this email.",
    ),
    "magic-link": dict(
        subject="Your Pneuma sign-in code",
        preheader="Your code to sign in to Pneuma. It works once.",
        heading="Sign in to Pneuma",
        intro="Type this code in the console to sign in. It works once and runs out after an hour.",
        action=code_and_button("Sign in"),
        note="Didn&rsquo;t ask to sign in? Someone may have typed your email by mistake. You can ignore this email.",
    ),
    "change-email": dict(
        subject="Confirm your new email for Pneuma",
        preheader="Confirm the change to your Pneuma sign-in email.",
        heading="Confirm your new email",
        intro="You asked to change your Pneuma sign-in from {{ .Email }} to {{ .NewEmail }}. Confirm to make the change.",
        action=BUTTON.format(label="Confirm new email"),
        note="Didn&rsquo;t ask for this? Don&rsquo;t click; your sign-in email stays as it is.",
    ),
    "reset-password": dict(
        subject="Reset your Pneuma password",
        preheader="Choose a new password for your Pneuma account.",
        heading="Reset your password",
        intro="Someone asked to reset the password for {{ .Email }}. Use the button below to choose a new one. The link works once and runs out after an hour.",
        action=BUTTON.format(label="Choose a new password"),
        note="Didn&rsquo;t ask for this? Your password hasn&rsquo;t changed; you can ignore this email.",
    ),
    "reauthentication": dict(
        subject="Your Pneuma verification code",
        preheader="Your code to confirm it's you.",
        heading="Confirm it&rsquo;s you",
        intro="Enter this code in Pneuma to continue:",
        action=CODE,
        note="Didn&rsquo;t ask for a code? You can ignore this email.",
    ),
}

subjects = {}
for name, t in TEMPLATES.items():
    with open(os.path.join(HERE, f"{name}.html"), "w", encoding="utf-8") as f:
        f.write(LAYOUT.format(**t))
    subjects[name] = t["subject"]
with open(os.path.join(HERE, "subjects.json"), "w", encoding="utf-8") as f:
    json.dump(subjects, f, indent=2)
print("wrote", ", ".join(TEMPLATES))
