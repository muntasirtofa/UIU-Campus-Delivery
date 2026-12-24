import csv
import io

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from xml.sax.saxutils import escape

from .pricing import DHAKA

GREEN, INK, LINE = colors.HexColor("#08624A"), colors.HexColor("#10231C"), colors.HexColor("#D9E1D8")
LABEL = {"topup": "Top-up", "hold": "Delivery payment", "refund": "Refund", "settlement": "Delivery earning", "settlement_reversal": "Earning on hold", "resolution": "Case settled",
         "cancellation_fee": "Cancellation", "clearance": "Earning cleared", "bonus": "Bonus", "withdrawal_request": "Withdrawal", "withdrawal_paid": "Withdrawal paid", "withdrawal_returned": "Withdrawal returned", "adjustment": "Adjustment"}


def csv_safe(v) -> str:
    """Stop spreadsheet apps running user text as a formula."""
    s = "" if v is None else str(v)
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") and not s.lstrip("-").replace(".", "", 1).isdigit() else s


def to_csv(header, rows) -> bytes:
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(header)
    w.writerows([csv_safe(c) for c in r] for r in rows)
    return out.getvalue().encode("utf-8-sig")


def csv_statement(rows) -> bytes:
    return to_csv(["Date", "Type", "Details", "Wallet", "Amount (BDT)", "Balance (BDT)"],
                  [[r["created_at"].astimezone(DHAKA).strftime("%Y-%m-%d %H:%M"), LABEL[r["kind"]], r["memo"], r["wallet"].replace("partner_", ""), f"{r['amount'] / 100:.2f}", f"{r['balance_after'] / 100:.2f}"] for r in rows])


def pdf_statement(user, side, start, opening, rows) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=18 * mm, bottomMargin=18 * mm, title=f"Statement {start:%B %Y}", author="UIU Campus Delivery")
    p = lambda size, color=INK, font="Helvetica", lead=1.35: ParagraphStyle("s", fontName=font, fontSize=size, textColor=color, leading=size * lead)
    money = lambda v: f"{v / 100:,.2f}"
    total_in, total_out = sum(r["amount"] for r in rows if r["amount"] > 0), sum(r["amount"] for r in rows if r["amount"] < 0)
    body = [Paragraph("UIU Campus Delivery", p(20, GREEN, "Helvetica-Bold")), Paragraph(f"{side.capitalize()} wallet statement, {start:%B %Y}", p(11)), Spacer(1, 6 * mm),
            Paragraph(f"{escape(user['full_name'])}<br/>{escape(user['email'])}", p(9.5)), Spacer(1, 6 * mm)]
    summary = Table([["Opening balance", "Money in", "Money out", "Closing balance"], [money(opening), money(total_in), money(total_out), money(opening + total_in + total_out)]], colWidths=[43.5 * mm] * 4)
    summary.setStyle(TableStyle([("FONT", (0, 0), (-1, 0), "Helvetica", 8), ("FONT", (0, 1), (-1, 1), "Helvetica-Bold", 13), ("TEXTCOLOR", (0, 0), (-1, -1), INK), ("BOX", (0, 0), (-1, -1), .6, LINE), ("INNERGRID", (0, 0), (-1, -1), 0, colors.white), ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 1), (-1, 1), 9)]))
    body += [summary, Spacer(1, 7 * mm)]
    if rows:
        cell = p(8.2)
        data = [["Date", "Type", "Details", "Amount", "Balance"]] + [[r["created_at"].astimezone(DHAKA).strftime("%d %b %H:%M"), LABEL[r["kind"]] + (" (pending)" if r["wallet"] == "partner_pending" else ""), Paragraph(escape(r["memo"]), cell), money(r["amount"]), money(r["balance_after"])] for r in rows]
        t = Table(data, colWidths=[25 * mm, 45 * mm, 56 * mm, 24 * mm, 24 * mm], repeatRows=1)
        t.setStyle(TableStyle([("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 8), ("FONT", (0, 1), (-1, -1), "Helvetica", 8.2), ("BACKGROUND", (0, 0), (-1, 0), GREEN), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white), ("LINEBELOW", (0, 1), (-1, -1), .4, LINE), ("ALIGN", (3, 0), (-1, -1), "RIGHT"), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 4.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5)]))
        body.append(t)
    else:
        body.append(Paragraph("No transactions this month.", p(10)))
    body += [Spacer(1, 6 * mm), Paragraph("Amounts in Bangladeshi taka (BDT). Times in Asia/Dhaka.", p(8, colors.HexColor("#55675F")))]
    doc.build(body)
    return buf.getvalue()
