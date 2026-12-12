// Reviewed multilingual help for specific, common questions.
// A match requires the indexed source at an immutable revision.
export const keyBackupAnswers = {
  en: 'Keep a private offline backup of your Nostr secret key in a safe place. If Nostr.buzz holds the key, open Back up your key in the account menu. If you use an external signer, use its backup procedure. Never share your key or paste it into chat. Your public key alone cannot restore a lost secret key.',
  fa: 'از کلید خصوصی نوستر یک نسخهٔ پشتیبان آفلاین در جای امن نگه دارید. اگر کلید در Nostr.buzz است، از منوی حساب گزینهٔ پشتیبان‌گیری از کلید را باز کنید. اگر از امضاکنندهٔ جداگانه استفاده می‌کنید، از روش پشتیبان‌گیری همان استفاده کنید. کلید را برای کسی نفرستید و در چت وارد نکنید. با کلید عمومی به‌تنهایی نمی‌توان کلید خصوصی گم‌شده را بازیابی کرد.',
  ar: 'احتفظ بنسخة احتياطية خاصة من مفتاح نوستر السري في مكان آمن دون اتصال. إذا كان المفتاح محفوظًا في Nostr.buzz، افتح خيار النسخ الاحتياطي للمفتاح في قائمة الحساب. وإذا كنت تستخدم تطبيق توقيع مستقلًا، فاتبع طريقة النسخ الاحتياطي فيه. لا تشارك مفتاحك ولا تلصقه في المحادثة. المفتاح العام وحده لا يستعيد مفتاحًا خاصًا مفقودًا.',
};

export const zapAnswers = {
  en: 'A zap is a Lightning payment linked to a Nostr profile or event. In NIP-57 the sender requests an invoice with a kind 9734 event, and the recipient’s Lightning service issues a kind 9735 receipt reporting that the invoice was paid.',
  fa: 'زپ یک پرداخت از طریق شبکهٔ لایتنینگ است که به یک حساب یا رویداد نوستر مربوط می‌شود. در NIP-57 فرستنده با رویداد نوع ۹۷۳۴ درخواست فاکتور می‌کند و سرویس لایتنینگ گیرنده با رسید نوع ۹۷۳۵ اعلام می‌کند که فاکتور پرداخت شده است.',
  ar: 'الزاب دفعة عبر شبكة لايتنينغ مرتبطة بحساب أو حدث على نوستر. في NIP-57 يطلب المرسِل فاتورة بالحدث 9734، وبعد سدادها تُصدر خدمة لايتنينغ لدى المستلِم إيصالًا بالحدث 9735.',
};

export const relayAnswers = {
  en: 'A Nostr relay is a server that receives signed events from apps over WebSocket. It decides which events to accept and store, and sends events matching each client’s subscription filters.',
  fa: 'رله یک سرور است که رویدادهای امضاشده را از برنامه‌های نوستر دریافت می‌کند. هر رله طبق سیاست خود تصمیم می‌گیرد کدام رویدادها را بپذیرد و نگه دارد و رویدادهای مطابق فیلتر را برای مشترکان می‌فرستد.',
  ar: 'المرحِّل في نوستر خادم يستقبل الأحداث الموقَّعة من التطبيقات. يختار الأحداث التي يقبلها ويحفظها بحسب سياسته، ويرسل لكل مشترك الأحداث التي تطابق مرشِّحات اشتراكه.',
};

const relayQuestions = {
  en: /^(?:(?:what (?:is|are)|explain) (?:a |the )?(?:nostr )?relays?|what does (?:a |the )?(?:nostr )?relay do)(?: in nostr)?$/,
  fa: /^(?:(?:نقش )?رله(?: در (?:نوستر|نستر|nip[- ]?01))? (?:چیست|چیه|چه کار(?:ی)? (?:انجام می دهد|می کند))|رله یعنی (?:چه|چی))$/,
  ar: /^(?:ما (?:هو|هي|دور|وظيفة)|ماذا يفعل) (?:خادم الترحيل|خادم ترحيل|المرحل|الريلاي|الرليه|المرحلات)(?: في (?:شبكة )?(?:نوستر|nostr))?$/,
};

const zapQuestions = {
  en: /^(?:what (?:is|are)|explain|define) (?:a |an |the )?(?:(?:nostr|lightning) )?zaps?(?: (?:receipts?|requests?))?$/,
  fa: /^(?:زپ|رسید زپ|درخواست زپ) (?:در نوستر )?(?:چیست|چیه|یعنی چه|یعنی چی)$/,
  ar: /^(?:ما (?:هو|هي|معنى)|اشرح) (?:ال)?(?:(?:إيصال|ايصال|طلب) (?:ال)?)?(?:زاب|زاپ|zap)$/,
};

const backupQuestions = {
  en: /^(?:(?:explain )?how (?:to|i can|people can|we can)|how (?:do|can|should) (?:i|we)) (?:safely )?(?:back up|recover|restore) (?:a |the |my |our |their )?(?:lost |nostr )?(?:(?:secret|private) key|nsec)(?: safely)?$/,
  fa: /^(?:چطور|چگونه|چطوری|چه طور) (?:می ?(?:توانم|تونم) )?(?:از )?کلید خصوصی(?: نوستر)?(?: خودم| خود| ام| من)? (?:را |رو )?(?:نسخه (?:ی )?پشتیبان (?:بگیرم|بگیرن|تهیه کنم)|پشتیبان بگیرم|بازیابی کنم)$/,
  ar: /^(?:كيف (?:يمكنني أن |يمكنني )?|ما هي طريقة )(?:أحتفظ بنسخة احتياطية (?:من |ل)|أنسخ احتياطيا |(?:أستعيد|استعيد|أسترجع) )(?:مفتاحي|مفتاح|المفتاح) (?:الخاص|السري)(?: في نوستر)?$/,
};

function questionText(text) {
  // Accept common brevity requests after a question. Leave other questions and
  // modifiers intact so broader requests still reach the model.
  return text.normalize('NFKC').toLowerCase().replace(/[\u064b-\u065f\u0670]/gu, '')
    .replace(/\u200c/gu, ' ').replace(/[۰-۹]/gu, c => String(c.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/gu, c => String(c.charCodeAt(0) - 1632))
    .replace(/[؟?.!]\s*(?:please (?:answer|explain) (?:briefly|in one (?:short )?sentence)(?: in english)?|أجب بجملة واحدة(?: بالعربية)?|کوتاه (?:پاسخ|جواب) بده)[.!؟?\s]*$/u, '')
    .replace(/[؟?.!]+$/gu, '').replace(/\s+/gu, ' ').trim()
    .replace(/^(?:please |لطفا |من فضلك )/u, '').replace(/^(?:تو )?در (?:یک|یه) جمله بگو /u, '');
}

const topics = [
  {id:'nip-01', path:/^https:\/\/github\.com\/nostr-protocol\/nips\/blob\/[a-f0-9]{40}\/01\.md$/u,
    qualifier:/ (?:according to|under|in|في|طبق|در) nip[- ]?0?1$/u, questions:relayQuestions, answers:relayAnswers},
  {id:'nip-57', path:/^https:\/\/github\.com\/nostr-protocol\/nips\/blob\/[a-f0-9]{40}\/57\.md$/u,
    qualifier:/ (?:according to|under|in|في|طبق|در) nip[- ]?57$/u, questions:zapQuestions, answers:zapAnswers},
  {id:'buzz-key-backup', path:/^https:\/\/github\.com\/nostr-buzz\/nostr-buzz\/blob\/[a-f0-9]{40}\/src\/components\/auth\/KeyBackup\.tsx$/u,
    questions:backupQuestions, answers:keyBackupAnswers},
];

export function reviewedAnswer(text, docs) {
  const question = questionText(text);
  for (const topic of topics) {
    const phrase = topic.qualifier ? question.replace(topic.qualifier, '') : question;
    const lang = Object.keys(topic.questions).find(lang => topic.questions[lang].test(phrase));
    if (!lang) continue;
    const source = docs.find(doc => doc.id === topic.id && topic.path.test(doc.url));
    if (source) return { text: topic.answers[lang], source };
  }
}
