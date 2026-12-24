"""Outgoing email through any SMTP server."""
import asyncio
import logging
import smtplib
import ssl
from email.message import EmailMessage

from .config import get_config
from .errors import AppError

log = logging.getLogger("campus.mail")


def enabled() -> bool:
    return bool(get_config().smtp_host)


def _deliver(msg: EmailMessage):
    c, tls = get_config(), ssl.create_default_context()
    connect = smtplib.SMTP_SSL(c.smtp_host, c.smtp_port, timeout=20, context=tls) if c.smtp_port == 465 else smtplib.SMTP(c.smtp_host, c.smtp_port, timeout=20)
    with connect as s:
        if c.smtp_port != 465 and c.smtp_host not in ("localhost", "127.0.0.1"):
            s.starttls(context=tls)  # never send codes or the password in the clear
        if c.smtp_user:
            s.login(c.smtp_user, c.smtp_password)
        s.send_message(msg)


async def send(to: str, subject: str, body: str):
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = get_config().mail_from, to, subject
    msg.set_content(body)
    try:
        await asyncio.to_thread(_deliver, msg)
    except (OSError, smtplib.SMTPException) as e:
        log.error("email could not be sent: %s", type(e).__name__)
        raise AppError(502, "email_failed", "We could not send the email. Check the address, then try again in a minute.")
