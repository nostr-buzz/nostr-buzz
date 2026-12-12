"""Private, room-scoped API client. Conversation data never goes in a URL or log."""
import json
import re
import unicodedata
from functools import cache
from mnemonic import Mnemonic
from uuid import uuid4

import aiohttp


class BridgeError(Exception):
    def __init__(self, status: int):
        super().__init__(f'Assistant bridge status {status}')
        self.status = status


class Bridge:
    def __init__(self, http: aiohttp.ClientSession, url: str, secret: str, room: str, lease: str):
        if not room or not re.fullmatch(r'[A-Za-z0-9_-]{32,128}', lease):
            raise ValueError('Invalid assistant dispatch')
        self.http = http
        self.url = url.rstrip('/') + '/internal/assistant/'
        self.headers = {'Authorization': f'Bearer {secret}'}
        self.room = room
        self.lease = lease

    async def call(self, operation: str, **fields):
        async with self.http.post(self.url + operation, allow_redirects=False, headers=self.headers,
                                  json={'room': self.room, 'lease': self.lease, **fields},
                                  timeout=aiohttp.ClientTimeout(total=6)) as res:
            if not 200 <= res.status < 300:
                raise BridgeError(res.status)
            if res.status == 204:
                return {}
            body = bytearray()
            async for chunk in res.content.iter_chunked(8192):
                body.extend(chunk)
                if len(body) > 256 * 1024:
                    raise ValueError('Assistant context exceeds limit')
            return json.loads(body) if body else {}


# Screen recognized text before it reaches retrieval, model context or transcription output.
_SECRET = re.compile(r'(?:nsec1|ncryptsec1)[a-z0-9]{6,}|(?:bunker|nostr\+walletconnect|nostrwalletconnect)://'
                     r'|\b(?:cashu[ab]|sk-|gh[pousr]_|xox[baprs]-)[\w-]{10,}|\b[0-9a-f]{64}\b'
                     r'|-----BEGIN [A-Z ]*PRIVATE KEY-----|\beyJ[\w-]{8,}\.[\w-]+\.[\w-]+'
                     r'|(?:password|passphrase|seed phrase|recovery phrase|mnemonic|private key|api key|access token|'
                     r'رمز عبور|عبارت بازیابی|کلید خصوصی|كلمة المرور|عبارة الاسترداد|المفتاح الخاص)\s*[:=]\s*\S+'
                     r'|\b(?:my|our) (?:password|passphrase|seed phrase|recovery phrase|mnemonic|api key|private key) is \S+'
                     r'|(?:رمز عبور|عبارت بازیابی|کلید خصوصی)\s+من\s*[:=]?\s+\S+'
                     r'|(?:كلمة مروري|مفتاحي الخاص)\s+(?:هي|هو)\s+\S+', re.I)


@cache
def seed_lists():
    return [frozenset(unicodedata.normalize('NFKC', w) for w in Mnemonic(lang).wordlist)
            for lang in Mnemonic.list_languages()]


def safe_input(text: str) -> bool:
    text = unicodedata.normalize('NFKC', text).translate(dict.fromkeys((0x200b,0x200c,0x200d,0xfeff)))
    if not text.strip() or len(text.encode('utf-8')) > 8192 or _SECRET.search(text):
        return False
    words = re.findall(r'[^\W\d_]+', text.lower())
    if len(words) >= 12:
        for dictionary in seed_lists():
            run = 0
            for word in words:
                run = run + 1 if word in dictionary else 0
                if run >= 12:
                    return False
    return True


class VoiceTurn:
    def __init__(self, text: str):
        self.id = str(uuid4())
        self.text = text
        self.baseline = (0, 0)
        self.reviewed = False
