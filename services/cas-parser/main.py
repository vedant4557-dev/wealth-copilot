"""
CAS Parser Service — hardened for production
Security: X-Service-Key auth, MIME validation, 10MB limit, PAN hashing
"""

import os, io, hashlib, re
from datetime import datetime
from typing import Optional

import magic
from fastapi import FastAPI, HTTPException, Header, UploadFile, File, Depends
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import pdfplumber

app = FastAPI(title="CAS Parser", version="2.0.0")

INTERNAL_KEY  = os.environ.get("INTERNAL_SERVICE_KEY", "")
MAX_FILE_SIZE = 10 * 1024 * 1024  # 10 MB

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://api:4000"],
    allow_methods=["POST"],
    allow_headers=["*"],
)

async def verify_service_key(x_service_key: str = Header(...)):
    if not INTERNAL_KEY or x_service_key != INTERNAL_KEY:
        raise HTTPException(401, "Invalid service key")

class Transaction(BaseModel):
    fund_name: str
    isin:      Optional[str]
    folio:     Optional[str]
    date:      str
    txn_type:  str
    units:     Optional[float]
    nav:       Optional[float]
    amount:    Optional[float]

class ParseResult(BaseModel):
    investor_name: Optional[str]
    pan_hash:      Optional[str]
    email:         Optional[str]
    mobile:        Optional[str]
    transactions:  list[Transaction]
    fund_isins:    list[str]
    page_count:    int
    parse_version: str = "2.0"

TXN_TYPE_MAP = {
    "purchase": "PURCHASE", "sip": "SIP", "redemption": "REDEMPTION",
    "switch in": "SWITCH_IN", "switch out": "SWITCH_OUT",
    "dividend": "DIVIDEND_REINVEST", "bonus": "BONUS",
    "systematic": "SIP", "transfer in": "PURCHASE", "transfer out": "REDEMPTION",
}

DATE_FORMATS = ["%d-%b-%Y", "%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y"]

def parse_date(s: str) -> Optional[str]:
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(s.strip(), fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None

def hash_pan(pan: str) -> str:
    return hashlib.sha256(pan.upper().encode()).hexdigest()

@app.post("/parse", response_model=ParseResult, dependencies=[Depends(verify_service_key)])
async def parse_cas(file: UploadFile = File(...)):
    contents = await file.read()
    if len(contents) > MAX_FILE_SIZE:
        raise HTTPException(413, "File too large. Max 10MB")
    mime = magic.from_buffer(contents[:2048], mime=True)
    if mime != "application/pdf":
        raise HTTPException(415, f"Invalid file type: {mime}. Only PDF accepted.")
    try:
        return extract_cas_data(io.BytesIO(contents))
    except Exception as e:
        raise HTTPException(422, f"Failed to parse CAS: {str(e)}")

@app.get("/health")
def health():
    return {"status": "ok", "version": "2.0.0"}

def extract_cas_data(pdf_bytes: io.BytesIO) -> ParseResult:
    transactions: list[Transaction] = []
    investor_name = pan_hash = email = mobile = None
    found_isins: set[str] = set()

    with pdfplumber.open(pdf_bytes) as pdf:
        page_count = len(pdf.pages)
        full_text  = "\n".join(page.extract_text() or "" for page in pdf.pages)
        lines      = full_text.split("\n")

        current_fund = current_isin = current_folio = None

        for line in lines:
            line = line.strip()
            if not line:
                continue

            if not investor_name:
                m = re.search(r"Name:\s*(.+)", line)
                if m: investor_name = m.group(1).strip()

            if not pan_hash:
                m = re.search(r"\b([A-Z]{5}\d{4}[A-Z])\b", line)
                if m: pan_hash = hash_pan(m.group(1))

            if not email:
                m = re.search(r"[\w.+-]+@[\w-]+\.[a-z]{2,}", line, re.I)
                if m: email = m.group(0)

            if not mobile:
                m = re.search(r"\b([6-9]\d{9})\b", line)
                if m: mobile = m.group(1)

            isin_m = re.search(r"ISIN\s*:\s*([A-Z]{2}[A-Z0-9]{10})", line, re.I)
            if isin_m:
                current_isin = isin_m.group(1)
                found_isins.add(current_isin)

            folio_m = re.search(r"Folio\s*(?:No\.?)?\s*:\s*(\S+)", line, re.I)
            if folio_m:
                current_folio = folio_m.group(1)

            if "Fund" in line and not isin_m:
                current_fund = line

            date_m = re.match(
                r"^(\d{2}[-/]\w{2,3}[-/]\d{4}|\d{2}[-/]\d{2}[-/]\d{4}|\d{4}-\d{2}-\d{2})", line
            )
            if date_m and current_isin:
                date_str = parse_date(date_m.group(1))
                if not date_str:
                    continue
                rest    = line[date_m.end():].strip()
                numbers = [float(n.replace(",", "")) for n in re.findall(r"[-+]?\d[\d,]*(?:\.\d+)?", rest)]
                txn_type = "PURCHASE"
                for kw, mapped in TXN_TYPE_MAP.items():
                    if kw in rest.lower():
                        txn_type = mapped
                        break
                transactions.append(Transaction(
                    fund_name=current_fund or "Unknown Fund",
                    isin=current_isin, folio=current_folio, date=date_str,
                    txn_type=txn_type,
                    units=abs(numbers[1]) if len(numbers) > 1 else None,
                    nav=numbers[2]        if len(numbers) > 2 else None,
                    amount=abs(numbers[0]) if numbers else None,
                ))

    return ParseResult(
        investor_name=investor_name, pan_hash=pan_hash,
        email=email, mobile=mobile,
        transactions=transactions, fund_isins=list(found_isins),
        page_count=page_count,
    )
