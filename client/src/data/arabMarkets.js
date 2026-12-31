// The Arab markets landing page, /arab-stocks-gold-crypto-tracker and its
// Arabic pair. The listings come from data/markets.js, so the page can only
// name exchanges the app really prices.
import { MARKETS } from './markets.js'

export const ARAB_MARKETS_SLUG = 'arab-stocks-gold-crypto-tracker'
const CODES = ['SA', 'EG', 'AE', 'QA', 'KW']
export const ARAB_MARKETS = CODES.map(c => MARKETS.find(m => m.code === c))
const EN = { SA: 'Saudi Arabia', EG: 'Egypt', AE: 'United Arab Emirates', QA: 'Qatar', KW: 'Kuwait' }
const AR = { SA: 'السعودية', EG: 'مصر', AE: 'الإمارات', QA: 'قطر', KW: 'الكويت' }
const AR_EX = { SA: 'تداول', EG: 'البورصة المصرية', AE: 'سوق دبي المالي وسوق أبوظبي', QA: 'بورصة قطر', KW: 'بورصة الكويت' }
const AR_CUR = { SAR: 'ريال سعودي', EGP: 'جنيه مصري', AED: 'درهم إماراتي', QAR: 'ريال قطري', KWD: 'دينار كويتي' }

const table = (head, rows) => `<table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c.replace(/&(?!amp;)/g, '&amp;')}</td>`).join('')}</tr>`).join('')}</tbody></table>`
const names = (m) => m.stocks.slice(0, 4).map(s => s.name).join(', ')

export const ARAB_PAGE = {
  en: {
    path: `/${ARAB_MARKETS_SLUG}`,
    title: 'Track Saudi, Egypt & UAE Stocks, Gold and Crypto | WalletLens',
    description: 'One free app for Tadawul, EGX, DFM, ADX, Qatar and Kuwait stocks with gold, crypto and cash. Full Arabic interface, zakat included, no account needed.',
    h1: 'Track Saudi, Egyptian and UAE stocks with gold and crypto in one app',
    body: `
<p>WalletLens is a free app that values Saudi, Egyptian, Emirati, Qatari and Kuwaiti stocks next to gold, crypto, US stocks and cash, in one total and in the currency you choose. The whole interface works in Arabic, right to left, and there is no account to create.</p>
<p><a href="/dashboard">Open WalletLens free</a></p>
<h2>Which Arab stock markets are covered?</h2>
${table(['Country', 'Exchange', 'Priced in', 'Examples'], ARAB_MARKETS.map(m => [EN[m.code], m.exchange, m.currency, names(m)]))}
<p>You can add any other listing on these exchanges by its ticker, such as 2222.SR for Saudi Aramco or COMI.CA for Commercial International Bank. Prices come from public market data and can be delayed, so use your broker's screen when you trade.</p>
<h2>What can I track next to the stocks?</h2>
<ul>
<li><strong>Gold and silver</strong> by the gram or the ounce, at the live metal price.</li>
<li><strong>Crypto:</strong> Bitcoin, Ethereum and more than 10,000 other coins.</li>
<li><strong>US and European stocks and ETFs</strong>, plus Istanbul, Mumbai, Tokyo and others.</li>
<li><strong>Cash, property and anything you value yourself.</strong></li>
</ul>
<h2>How do I add my holdings?</h2>
<ol>
<li>Take a screenshot of your broker or exchange app. WalletLens reads it on your device.</li>
<li>Or say it in Arabic or English, for example "I bought 100 Aramco shares".</li>
<li>Or type it, or import an Excel or CSV file.</li>
</ol>
<h2>Does it work out zakat?</h2>
<p>Yes. It adds up what you hold, checks it against the nisab (85 g of gold or 595 g of silver), follows the Hijri year and shows the 2.5% due. See the <a href="/zakat/">zakat page</a>. For a ruling on your own case, ask a scholar you trust.</p>
<h2>What it does not do</h2>
<ul>
<li>It does not connect to your broker or bank, so new trades are added by you.</li>
<li>It does not buy or sell. You keep your broker for that.</li>
<li>Oman, Bahrain, Jordan and Morocco stocks are not on the list yet. You can still record them by hand with your own price.</li>
</ul>`,
    faq: [
      { q: 'Is there one app for Saudi stocks, gold and crypto?', a: 'Yes. WalletLens tracks Tadawul stocks such as Saudi Aramco and Al Rajhi Bank together with gold by the gram, crypto and cash, and shows one total in riyals or any currency you choose. It is free and needs no account.' },
      { q: 'Can I track Egyptian stocks and gold in Egyptian pounds?', a: 'Yes. EGX stocks such as Commercial International Bank are priced in Egyptian pounds, and you can show the whole portfolio, gold included, in pounds.' },
      { q: 'Is the app fully in Arabic?', a: 'Yes. Menus, analysis and alerts are in Arabic with a right to left layout, and voice entry understands Arabic. English, French, Spanish, German and Italian are also available.' },
      { q: 'Are the prices live?', a: 'Crypto and gold update live. Stock prices come from public market data and can be delayed, more so outside the United States.' },
    ],
  },
  ar: {
    path: `/ar/${ARAB_MARKETS_SLUG}`,
    title: 'تابع الأسهم السعودية والمصرية والإماراتية مع الذهب والكريبتو',
    description: 'تطبيق مجاني واحد لأسهم تداول والبورصة المصرية ودبي وأبوظبي وقطر والكويت مع الذهب والعملات الرقمية والنقد. واجهة عربية كاملة وحساب للزكاة وبلا تسجيل.',
    h1: 'تابع أسهم السعودية ومصر والإمارات مع الذهب والعملات الرقمية في تطبيق واحد',
    body: `
<p>WalletLens تطبيق مجاني يقيّم الأسهم السعودية والمصرية والإماراتية والقطرية والكويتية إلى جانب الذهب والعملات الرقمية والأسهم الأمريكية والنقد، في رقم واحد وبالعملة التي تختارها. الواجهة كلها بالعربية من اليمين إلى اليسار، ولا تحتاج إلى إنشاء حساب.</p>
<p><a href="/dashboard">افتح WalletLens مجاناً</a></p>
<h2>ما أسواق الأسهم العربية المدعومة؟</h2>
${table(['الدولة', 'السوق', 'عملة السعر', 'أمثلة'], ARAB_MARKETS.map(m => [AR[m.code], AR_EX[m.code], AR_CUR[m.currency], names(m)]))}
<p>يمكنك إضافة أي سهم آخر في هذه الأسواق برمزه، مثل 2222.SR لأرامكو السعودية أو COMI.CA للبنك التجاري الدولي. تأتي الأسعار من بيانات سوق عامة وقد تتأخر، فاعتمد على شاشة وسيطك عند التداول.</p>
<h2>ماذا يمكنني أن أتابع مع الأسهم؟</h2>
<ul>
<li><strong>الذهب والفضة</strong> بالغرام أو الأونصة وبسعر المعدن اللحظي.</li>
<li><strong>العملات الرقمية:</strong> بيتكوين وإيثيريوم وأكثر من 10,000 عملة أخرى.</li>
<li><strong>الأسهم والصناديق الأمريكية والأوروبية</strong>، وأسواق إسطنبول ومومباي وطوكيو وغيرها.</li>
<li><strong>النقد والعقار</strong> وأي أصل تحدد قيمته بنفسك.</li>
</ul>
<h2>كيف أضيف ما أملكه؟</h2>
<ol>
<li>التقط صورة لشاشة تطبيق الوسيط أو المنصة، ويقرؤها WalletLens على جهازك.</li>
<li>أو قلها بصوتك بالعربية أو الإنجليزية، مثل: "اشتريت 100 سهم أرامكو".</li>
<li>أو اكتبها، أو استورد ملف Excel أو CSV.</li>
</ol>
<h2>هل يحسب الزكاة؟</h2>
<p>نعم. يجمع ما تملكه ويقارنه بالنصاب (85 غراماً من الذهب أو 595 غراماً من الفضة)، ويتابع الحول الهجري، ويعرض مقدار 2.5% المستحق. راجع <a href="/ar/zakat/">صفحة الزكاة</a>، واسأل عالماً تثق به عن حالتك الخاصة.</p>
<h2>ما الذي لا يفعله؟</h2>
<ul>
<li>لا يتصل بوسيطك أو بنكك، لذلك تضيف الصفقات الجديدة بنفسك.</li>
<li>لا يبيع ولا يشتري. يبقى ذلك عند وسيطك.</li>
<li>أسهم عُمان والبحرين والأردن والمغرب ليست في القائمة بعد، ويمكنك تسجيلها يدوياً بسعر تحدده.</li>
</ul>`,
    faq: [
      { q: 'هل يوجد تطبيق واحد للأسهم السعودية والذهب والعملات الرقمية؟', a: 'نعم. يتابع WalletLens أسهم تداول مثل أرامكو السعودية ومصرف الراجحي مع الذهب بالغرام والعملات الرقمية والنقد، ويعرض مجموعاً واحداً بالريال أو بأي عملة تختارها. وهو مجاني وبلا حساب.' },
      { q: 'هل يمكنني متابعة الأسهم المصرية والذهب بالجنيه المصري؟', a: 'نعم. تُسعَّر أسهم البورصة المصرية مثل البنك التجاري الدولي بالجنيه، ويمكنك عرض المحفظة كلها بالجنيه بما فيها الذهب.' },
      { q: 'هل التطبيق بالعربية بالكامل؟', a: 'نعم. القوائم والتحليل والتنبيهات بالعربية من اليمين إلى اليسار، والإدخال الصوتي يفهم العربية.' },
      { q: 'هل الأسعار لحظية؟', a: 'تتحدث أسعار العملات الرقمية والذهب لحظياً. أما أسعار الأسهم فتأتي من بيانات سوق عامة وقد تتأخر، خصوصاً خارج الولايات المتحدة.' },
    ],
  },
}
