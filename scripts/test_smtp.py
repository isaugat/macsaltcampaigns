#!/usr/bin/env python3
"""Send one private SMTP setup test to the Mac Salt Gmail inbox."""

import getpass
import smtplib
import ssl
from email.message import EmailMessage

SENDER = "macsaltcampaign@gmail.com"


def main():
    password = getpass.getpass("Google app password (input is hidden): ").replace(" ", "")
    if not password:
        raise SystemExit("No app password entered. Nothing was sent.")
    message = EmailMessage()
    message["From"] = f"Mac Salt Campaign <{SENDER}>"
    message["To"] = SENDER
    message["Subject"] = "Mac Salt Campaign SMTP setup test"
    message.set_content("This test confirms that Mac Salt Campaign can send through Gmail SMTP. No account was created.\n")
    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=ssl.create_default_context(), timeout=15) as smtp:
            smtp.login(SENDER, password)
            smtp.send_message(message)
    except smtplib.SMTPAuthenticationError:
        raise SystemExit("Gmail rejected the app password. Check 2-Step Verification and create a new app password.")
    except (OSError, smtplib.SMTPException) as error:
        raise SystemExit(f"SMTP test failed: {type(error).__name__}. Nothing was stored in this project.")
    print(f"Test email sent to {SENDER}. Check its inbox and spam folder.")


if __name__ == "__main__":
    main()
