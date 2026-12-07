/**
 * demoQuestions.js — Tizimga kirmagan mehmon ustozlar uchun ochiq 5 savollik
 * interaktiv namuna to'plamlari (0 Firestore read, 0 API so'rov).
 *
 * Har bir savol VM 572-son nizom attestatsiya spetsifikatsiyasi darajasida,
 * ilmiy izoh va eslab qolish kaliti (mnemonika) bilan tuzilgan.
 */
import { TOIFA_SALARY } from '../config';

export const DEMO_SUBJECTS = [
  { id: 'pedmahorat', label: 'Pedmahorat (Barcha fanlar)' },
  { id: 'boshlangich', label: "Boshlang'ich ta'lim" },
  { id: 'til', label: 'Ona tili va adabiyot' },
  { id: 'matematika', label: 'Matematika' },
  { id: 'tarix', label: 'Tarix' },
  { id: 'ingliz', label: 'Ingliz tili' },
  { id: 'chqbt', label: 'CHQBT va huquq' },
];

export const DEMO_QUESTIONS = {
  pedmahorat: [
    {
      id: 'demo_ped_1',
      q: "L.S. Vigotskiyning «Yaqin rivojlanish zonasi» (ZPD) nazariyasiga ko'ra, samarali ta'lim qaysi nuqtada yuz beradi?",
      opts: [
        "O'quvchi hech kimning yordamisiz oson bajaradigan topshiriqlarda",
        "O'quvchi mustaqil bajara olmaydigan, biroq ustoz ko'magida (skaffolding) uddalay oladigan vazifalarda",
        "Faqat yakuniy summativ nazorat ishlari topshirilayotgan vaqtda",
        "O'quvchining yosh xususiyatidan ikki bosqich yuqori murakkab nazariy mavzularda",
      ],
      correct: 1,
      explanation: "Yaqin rivojlanish zonasi — bolaning bugungi mustaqil darajasi bilan kattalar yoki ustoz yo'naltirishi (skaffolding) orqali erisha oladigan salohiyatli darajasi o'rtasidagi masofadir.",
      mnemonic: "ZPD = Ustoz ko'prigi (Skaffolding) bilan zabt etiladigan zona.",
    },
    {
      id: 'demo_ped_2',
      q: "Blum taksonomiyasining yangilangan (Anderson va Kratvol) shkalasida eng yuqori kognitiv bosqich qaysi?",
      opts: [
        'Tahlil qilish (Analyzing)',
        'Baholash (Evaluating)',
        'Yaratish (Creating)',
        "Qo'llash (Applying)",
      ],
      correct: 2,
      explanation: "2001-yilda L. Anderson va D. Kratvol yangilagan Blum taksonomiyasida «Baholash» 5-bosqichga tushirilib, eng yuqori 6-bosqich sifatida «Yaratish» (yangi mahsulot, model yoki yechim loyihalash) belgilangan.",
      mnemonic: "Eslab qolish -> Tushunish -> Qo'llash -> Tahlil -> Baholash -> YARATISH (cho'qqi).",
    },
    {
      id: 'demo_ped_3',
      q: "Dars jarayonida o'quvchilarning mavzuni qanchalik tushunayotganini darhol aniqlab, o'qitish usulini moslashtirish qanday baholash turiga kiradi?",
      opts: [
        'Summativ (yakuniy) baholash',
        'Formativ (shakllantiruvchi) baholash',
        'Mezonli attestatsion baholash',
        'Reyting-sertifikatsion baholash',
      ],
      correct: 1,
      explanation: "Formativ baholash — o'quv jarayoni DAVOMIDA bo'shliqlarni o'z vaqtida ko'rish va o'quvchiga rivojlantiruvchi teskari aloqa (feedback) berish uchun qo'llanadi.",
      mnemonic: "Formativ = Jarayonni shakllantiradi; Summativ = Yakunda sarhisob qiladi.",
    },
    {
      id: 'demo_ped_4',
      q: "Pedagogning kasb standartiga ko'ra, «refleksiya» ko'nikmasi nimani anglatadi?",
      opts: [
        "O'quvchilar davomatini elektron jurnalda o'z vaqtida qayd etishni",
        "O'z darsi va pedagogik faoliyatini tanqidiy tahlil qilib, yutuq hamda kamchiliklar asosida takomillashtirishni",
        "Darslikdagi mavzularni taqvim-mavzu rejaga o'zgartirishsiz ko'chirishni",
        "Ota-onalar yig'ilishini har chorak yakunida o'tkazishni",
      ],
      correct: 1,
      explanation: "Pedagogik refleksiya — o'qituvchining o'z faoliyati, qabul qilgan qarorlari va dars samaradorligiga tashqaridan nazar tashlab, kasbiy o'sish xulosasini chiqarishidir.",
      mnemonic: "Refleksiya = Ko'zgu (o'z darsini tahlil qilish).",
    },
    {
      id: 'demo_ped_5',
      q: "Malaka toifa attestatsiyasining (VM 572-son nizom) 100 ballik baholash mezonida Oliy malaka toifasi va +70% Vazir ustamasi nomzodligi uchun kamida necha ball talab etiladi?",
      opts: [
        '70 ball (35 ta savol)',
        '80 ball (40 ta savol)',
        '86 ball (43 ta savol)',
        '90 ball (45 ta savol)',
      ],
      correct: 2,
      explanation: "VM 572-son nizomga muvofiq: 56–69 ball — II toifa, 70–85 ball — I toifa, 86 va undan yuqori ball (50 tadan kamida 43 ta to'g'ri javob) — Oliy toifa hamda Vazir jamg'armasi (+70%) ustamasi nomzodligi me'yoridir.",
      mnemonic: "56 = II toifa · 70 = I toifa · 86 = Oliy toifa (+70% Vazir ustamasi).",
    },
  ],
  boshlangich: [
    {
      id: 'demo_bosh_1',
      q: "Boshlang'ich sinflarda savod o'rgatish davrida qo'llaniladigan asosiy metod qaysi?",
      opts: [
        'Faqat bo\'g\'inlab yodlatish metodi',
        'Analitik-sintetik (tahlil-tarkib) tovush metodi',
        'Grammatik-tarjima metodi',
        'Konsentrik ma\'ruza metodi',
      ],
      correct: 1,
      explanation: "Hozirgi o'zbek boshlang'ich ta'lim metodikasida savod o'rgatish analitik-sintetik tovush metodiga asoslanadi: gap -> so'z -> bo'g'in -> tovush (tahlil) va tovush -> bo'g'in -> so'z (tarkib).",
      mnemonic: "Avval ajratamiz (analiz), keyin qo'shamiz (sintez).",
    },
    {
      id: 'demo_bosh_2',
      q: "To'g'ri to'rtburchakning perimetri 36 sm, bo'yi esa enidan 4 sm uzun. Shu to'g'ri to'rtburchakning yuzini toping.",
      opts: ['77 kv.sm', '80 kv.sm', '96 kv.sm', '64 kv.sm'],
      correct: 0,
      explanation: "P = 2(a + b) = 36 => a + b = 18 sm. a - b = 4 bo'lgani uchun: a = 11 sm, b = 7 sm. Yuzi S = 11 * 7 = 77 kv.sm.",
      mnemonic: "Yarim perimetr 18: 11 + 7 = 18, 11 * 7 = 77.",
    },
    {
      id: 'demo_bosh_3',
      q: "Qaysi qatordagi barcha so'zlarda tutuq belgisi (') tovushni cho'zib talaffuz qilish vazifasini bajargan?",
      opts: [
        "ma'no, ra'no, ta'lim",
        "jur'at, sur'at, tal'at",
        "mas'ul, san'at, qat'iy",
        "in'om, mash'al, qal'a",
      ],
      correct: 0,
      explanation: "Unli harfdan keyin kelgan tutuq belgisi (ma'no, ra'no, ta'lim) o'sha unlini cho'zib talaffuz qilishga xizmat qiladi; undoshdan keyin kelsa (sur'at, san'at) bo'g'inni ajratadi.",
      mnemonic: "Unli + ' = cho'zish; Undosh + ' = ajratish.",
    },
    {
      id: 'demo_bosh_4',
      q: "PIRLS xalqaro tadqiqoti boshlang'ich sinf bitiruvchilarining (4-sinf) qaysi kompetensiyasini baholaydi?",
      opts: [
        "Matematik va tabiiy-ilmiy hisoblash tezligini",
        "Matnni o'qish va tushunish darajasini",
        "Xorijiy tilda erkin so'zlashish ko'nikmasini",
        "Kompyuter savodxonligi va algoritmlashni",
      ],
      correct: 1,
      explanation: "PIRLS (Progress in International Reading Literacy Study) har 5 yilda 4-sinf o'quvchilarining badiiy va axborot matnlarini o'qib tushunish savodxonligini baholaydi.",
      mnemonic: "PIRLS dagi 'R' = Reading (4-sinf o'qish savodxonligi).",
    },
    {
      id: 'demo_bosh_5',
      q: "O'simlik bargida quyosh nuri ta'sirida karbonat angidrid va suvdan organik modda hamda kislorod hosil bo'lish jarayoni nima deyiladi?",
      opts: ['Transpiratsiya', 'Fotosintez', 'Nafas olish', 'Changlanish'],
      correct: 1,
      explanation: "Fotosintez jarayonida xlorofill donachalari yorug'lik energiyasi yordamida anorganik moddalardan glyukoza (organik modda) sintezlaydi va havoga erkin kislorod chiqaradi.",
      mnemonic: "Foto (yorug'lik) + sintez (hosil qilish).",
    },
  ],
  til: [
    {
      id: 'demo_til_1',
      q: "Qaysi qatorda fonetik yozuv qoidasi asosida yozilgan so'zlar berilgan?",
      opts: [
        'kitobga, maktabdan, bargi',
        "yoshiga, ko'nglim, o'yna, sanoq",
        'uchta, ketdi, aytdi',
        'تoshkent, Samarqand, Buxoro',
      ],
      correct: 1,
      explanation: "Yosh+a -> yasha emas, ong+la -> angla, ko'ngil+im -> ko'nglim, o'yin+a -> o'yna, sana+oq -> sanoq so'zlarida o'zakdagi tovush o'zgarishi yozuvda ham aks etadi (fonetik tamoyil).",
      mnemonic: "Talaffuzdagi o'zgarish yozuvga ko'chsa — fonetik tamoyil.",
    },
    {
      id: 'demo_til_2',
      q: "Alisher Navoiyning «Xamsa» asaridagi qaysi doston muqaddima va xotimadan tashqari 7 ta hikoyat (etti iqlim musofirlari hikoyasi) qolipida qurilgan?",
      opts: [
        "«Hayrat ul-abror»",
        "«Farhod va Shirin»",
        "«Sab'ai sayyor»",
        "«Saddi Iskandariy»",
      ],
      correct: 2,
      explanation: "«Sab'ai sayyor» («Yetti sayyora») dostonida shoh Bahrom haftaning 7 kunida 7 xil rangdagi qasrda yetti iqlimdan kelgan musofirlarning 7 ta ibratli hikoyatini tinglaydi.",
      mnemonic: "Sab'a = 7 (7 qasr, 7 rang, 7 musofir hikoyati).",
    },
    {
      id: 'demo_til_3',
      q: "«Ilm o'rganish har bir inson uchun suv va havodek zarurdir» gapida ega qaysi so'z turkumi bilan ifodalangan?",
      opts: ['Ot', 'Harakat nomi', 'Sifatdosh', 'Ravishdosh'],
      correct: 1,
      explanation: "«Nimadir zarur? — Ilm o'rganish». Bu yerda «o'rganish» (-ish qo'shimchali harakat nomi) otlashib, gapda ega vazifasida kelgan.",
      mnemonic: "-ish / -uv / -moq = Harakat nomi.",
    },
    {
      id: 'demo_til_4',
      q: "Abdulla Qodiriyning «O'tkan kunlar» romanida «...o'zining shaxsiy manfaatini xalq manfaatiga qurbon qila olmagan rahbarlardan» deya tanqidiy baho kimning tilidan aytiladi?",
      opts: ['Yusufbek hoji', 'Otabek', 'Mirzakarim qutidor', 'Usta Alim'],
      correct: 0,
      explanation: "Yusufbek hoji Toshkent isyoni va qipchoq qirg'ini fojialarini chuqur tahlil qilib, el birligi yo'lida ichki nizo va mansabparastlikni keskin qoralaydi.",
      mnemonic: "Yusufbek hoji — romandagi davlatchilik va el birligi donishmandi.",
    },
    {
      id: 'demo_til_5',
      q: "Badiiy tasvirda jonsiz narsa yoki hodisaga insonga xos xususiyatlarni ko'chirish san'ati nima deyiladi?",
      opts: ['Mubolag\'a', 'Tashxis (jonlantirish)', 'Talmeh', 'Tazod'],
      correct: 1,
      explanation: "Tashxis («shaxs» o'zagidan) — tabiat hodisalari, buyum yoki tushunchalarga inson xislatlarini berish (masalan: «Shamol daraxt barglari bilan shivirlashdi»).",
      mnemonic: "TaSHXIS = SHAXSlantirish (jonlantirish).",
    },
  ],
  matematika: [
    {
      id: 'demo_mat_1',
      q: "f(x) = x³ - 6x² + 9x + 2 funksiyaning [0; 4] kesmadagi eng katta qiymatini toping.",
      opts: ['4', '6', '18', '2'],
      correct: 1,
      explanation: "f'(x) = 3x² - 12x + 9 = 3(x - 1)(x - 3) = 0 => x = 1 va x = 3. Qiymatlar: f(0) = 2, f(1) = 6, f(3) = 2, f(4) = 6. Eng katta qiymat: 6.",
      mnemonic: "Hosila nollari (1 va 3) + kesma uchlari (0 va 4) tekshiriladi.",
    },
    {
      id: 'demo_mat_2',
      q: "log₂(x - 1) + log₂(x + 1) = 3 tenglamaning haqiqiy ildizini toping.",
      opts: ['3', '-3 va 3', '2', '4'],
      correct: 0,
      explanation: "Aniqlanish sohasi: x > 1. log₂(x² - 1) = 3 => x² - 1 = 2³ = 8 => x² = 9 => x = ±3. Aniqlanish sohasiga (x > 1) faqat x = 3 kiradi.",
      mnemonic: "Logarifmda Avval Aniqlanish Sohasi (x > 1)!",
    },
    {
      id: 'demo_mat_3',
      q: "To'g'ri burchakli uchburchakning katetlari 6 va 8 ga teng. Unga ichki chizilgan aylananing radiusini toping.",
      opts: ['2', '2.5', '3', '5'],
      correct: 0,
      explanation: "Gipotenuza c = √(6² + 8²) = 10. To'g'ri burchakli uchburchakka ichki chizilgan aylana radiusi r = (a + b - c) / 2 = (6 + 8 - 10) / 2 = 2.",
      mnemonic: "r = (a + b - c) / 2; R = c / 2.",
    },
    {
      id: 'demo_mat_4',
      q: "Arifmetik progressiyada a₃ = 7 va a₇ = 19 bo'lsa, uning dastlabki 10 ta hadi yig'indisini (S₁₀) toping.",
      opts: ['145', '150', '135', '160'],
      correct: 0,
      explanation: "4d = a₇ - a₃ = 12 => d = 3. a₁ = a₃ - 2d = 7 - 6 = 1. S₁₀ = ((2*1 + 9*3) / 2) * 10 = (29 / 2) * 10 = 145.",
      mnemonic: "d = (a₇ - a₃) / 4 = 3; S₁₀ = 5 * (2a₁ + 9d).",
    },
    {
      id: 'demo_mat_5',
      q: "Idishda 4 ta oq va 6 ta qora shar bor. Tavakkaliga bitta shar olinganda uning oq chiqish ehtimoli qanday?",
      opts: ['0.4', '0.6', '0.25', '0.5'],
      correct: 0,
      explanation: "Jami teng imkoniyatli holatlar n = 4 + 6 = 10, qulay holatlar m = 4. P(A) = 4 / 10 = 0.4.",
      mnemonic: "P = Qulay holatlar / Jami holatlar.",
    },
  ],
  tarix: [
    {
      id: 'demo_tar_1',
      q: "Qoraxoniylar davlatida yer egaligining harbiy-ma'muriy xizmat evaziga soliq yig'ish huquqi bilan berilgan shakli nima deb atalgan?",
      opts: ['Vaqf', 'Iqto', 'Mulk', 'Suyurg\'ol'],
      correct: 1,
      explanation: "Qoraxoniylar davrida keng tarqalgan «iqto» tizimida iqtodor yerga emas, shu hududdan davlat foydasiga olinadigan soliqning muayyan qismiga egalik qilgan.",
      mnemonic: "Qoraxoniylar/Saljuqiylar = Iqto; Temuriylar = Suyurg'ol.",
    },
    {
      id: 'demo_tar_2',
      q: "Amir Temur tomonidan 1395-yilda To'xtamishxon ustidan hal qiluvchi g'alaba qozonilgan jang qaysi daryo bo'yida bo'lib o'tgan?",
      opts: ['Qunduzcha', 'Terek daryosi', 'Sirdaryo', 'Anqara'],
      correct: 1,
      explanation: "1391-yilda Qunduzcha jangi, 1395-yil 15-aprelda esa Shimoliy Kavkazdagi Terek daryosi bo'yida Oltin O'rda xoni To'xtamishxon ustidan uzil-kesil g'alaba qozonilgan.",
      mnemonic: "1391 = Qunduzcha (1-zarba); 1395 = Terek (yakuniy g'alaba).",
    },
    {
      id: 'demo_tar_3',
      q: "Turkistonda Mahmudxo'ja Behbudiy tomonidan yozilgan ilk milliy drama asari qaysi?",
      opts: ["«Padarkush»", "«Zaharli hayot»", "«Baxtsiz kuyov»", "«To'y»"],
      correct: 0,
      explanation: "Mahmudxo'ja Behbudiy 1911-yilda «Padarkush» («Otasini o'ldirgan») dramasini yozgan; asar o'qimagan va ilmsiz qolgan yoshlar fojiasini ochib bergan.",
      mnemonic: "Behbudiy = «Padarkush» (1911-yilda yozilgan, 1913–1914-yillarda sahnalashtirilgan).",
    },
    {
      id: 'demo_tar_4',
      q: "O'zbekiston Respublikasi Birlashgan Millatlar Tashkilotiga (BMT) qachon teng huquqli a'zo bo'lib qabul qilingan?",
      opts: [
        '1991-yil 31-avgust',
        '1992-yil 2-mart',
        '1992-yil 8-dekabr',
        '1993-yil 28-oktabr',
      ],
      correct: 1,
      explanation: "O'zbekiston Respublikasi 1992-yil 2-martda BMT Bosh Assambleyasining 46-sessiyasida BMTga rasman a'zo bo'lgan.",
      mnemonic: "2-mart 1992-yil = O'zbekiston bayrog'i BMT binosi oldida ko'tarilgan kun.",
    },
    {
      id: 'demo_tar_5',
      q: "Qadimgi Baqtriya va So'g'diyona hududlarida zardushtiylikning muqaddas kitobi hisoblangan manba qaysi?",
      opts: ['Rigveda', 'Avesto', 'Behistun bitiklari', 'O\'rxun-Enasoy yozuvlari'],
      correct: 1,
      explanation: "«Avesto» zardushtiylik dinining muqaddas kitobi hamda Markaziy Osiyo xalqlarining qadimgi tarixi, ijtimoiy hayoti va geografiyasi bo'yicha eng muhim yozma manbadir.",
      mnemonic: "Ezgu fikr, ezgu so'z, ezgu amal = Avesto.",
    },
  ],
  ingliz: [
    {
      id: 'demo_eng_1',
      q: 'Choose the grammatically correct sentence: "Had she prepared thoroughly, she ___ the C1 certificate on her first attempt."',
      opts: [
        'will obtain',
        'would have obtained',
        'would obtain',
        'had obtained',
      ],
      correct: 1,
      explanation: "Inverted Third Conditional («Had + S + V3, S + would have + V3») expresses an unreal past condition and its unreal past result.",
      mnemonic: "Had + V3 (past unreal) => would have + V3.",
    },
    {
      id: 'demo_eng_2',
      q: 'In ELT methodology, asking learners "Do I still live in London?" after teaching Present Perfect vs Past Simple is an example of:',
      opts: [
        'ICQs (Instruction Checking Questions)',
        'CCQs (Concept Checking Questions)',
        'Drilling',
        'Summative testing',
      ],
      correct: 1,
      explanation: "Concept Checking Questions (CCQs) verify whether learners have grasped the underlying meaning of target grammar or vocabulary, rather than asking 'Do you understand?'.",
      mnemonic: "CCQ = Checks Concept (meaning); ICQ = Checks Instructions (task).",
    },
    {
      id: 'demo_eng_3',
      q: 'Identify the correct collocation: "The ministry introduced sweeping reforms to ___ the gap between urban and rural schools."',
      opts: ['bridge', 'mend', 'connect', 'tie'],
      correct: 0,
      explanation: "In academic English, 'bridge the gap' (or 'narrow/close the gap') is the standard fixed collocation.",
      mnemonic: "Bridge / close / narrow + the gap.",
    },
    {
      id: 'demo_eng_4',
      q: 'Which reading sub-skill involves looking quickly through a text to locate a specific date, name, or number?',
      opts: ['Skimming', 'Scanning', 'Extensive reading', 'Inferring attitude'],
      correct: 1,
      explanation: "Scanning is searching rapidly for specific details (dates, figures, names), whereas skimming is reading quickly for the overall gist.",
      mnemonic: "Skimming = Gist (umumiy mazmun); Scanning = Specific fact (aniq detal).",
    },
    {
      id: 'demo_eng_5',
      q: 'Choose the correct form: "Neither the principal nor the teachers ___ aware of the schedule change yesterday."',
      opts: ['was', 'were', 'has been', 'is'],
      correct: 1,
      explanation: "With 'neither ... nor', the verb agrees in number with the closer subject ('the teachers' — plural) and matches the past time marker ('yesterday') => 'were'.",
      mnemonic: "Neither A nor B => fe'l yaqinroq egaga (B) moslashadi.",
    },
  ],
  chqbt: [
    {
      id: 'demo_chqbt_1',
      q: "Yangi tahrirdagi O'zbekiston Respublikasi Konstitutsiyasiga (2023-yil 30-aprel) ko'ra, Konstitutsiya necha bo'lim, bob va moddadan iborat?",
      opts: [
        "6 bo'lim, 26 bob, 128 modda",
        "6 bo'lim, 27 bob, 155 modda",
        "7 bo'lim, 28 bob, 160 modda",
        "5 bo'lim, 27 bob, 150 modda",
      ],
      correct: 1,
      explanation: "2023-yil 30-apreldagi referendumda qabul qilingan yangi tahrirdagi Konstitutsiya 6 bo'lim, 27 bob va 155 moddadan iborat (avval 128 modda edi).",
      mnemonic: "Yangi Konstitutsiya: 6 bo'lim · 27 bob · 155 modda.",
    },
    {
      id: 'demo_chqbt_2',
      q: "Arterial qon ketishining asosiy klinik belgisi va birinchi yordam ko'rsatish usuli qaysi?",
      opts: [
        "To'q qizil qon sekin oqadi; jarohatdan pastroqqa bosuvchi bog'lam qo'yiladi",
        "Alvon (och qizil) qon yurak urishiga mos favvora bo'lib otiladi; jarohatdan yuqoriroqqa jgut qo'yiladi",
        "Qon tomchilab chiqadi; faqat yod surtiladi",
        "Qon ko'pikli bo'ladi; sovuq suv quyiladi",
      ],
      correct: 1,
      explanation: "Arteriya tomiridan kislorodga boy alvon rangli qon yuqori bosimda pulsatsiya bilan otilib chiqadi; uni to'xtatish uchun barmoq bilan arteriyani suyakka bosish va jarohatdan YUQORIGA jgut qo'yish shart.",
      mnemonic: "Arteriya = Alvon favvora -> jarohatdan YUQORIGA jgut.",
    },
    {
      id: 'demo_chqbt_3',
      q: "AK-74 avtomatining kalibri necha millimetrga teng?",
      opts: ['7,62 mm', '5,45 mm', '9,0 mm', '5,56 mm'],
      correct: 1,
      explanation: "1974-yilda qurollanishga qabul qilingan Kalashnikov avtomati (AK-74) 5,45 mm kalibrli patronlarga mo'ljallangan (AKM esa 7,62 mm).",
      mnemonic: "AKM = 7,62 mm · AK-74 = 5,45 mm.",
    },
    {
      id: 'demo_chqbt_4',
      q: "Saf nizomiga ko'ra, «Orqaga buril!» komandasi qaysi yelka orqali va necha darajaga bajariladi?",
      opts: [
        "O'ng yelka orqali 90 darajaga",
        "Chap yelka orqali, chap tovonda va o'ng oyoq uchida 180 darajaga",
        "O'ng yelka orqali 180 darajaga",
        "Chap yelka orqali 90 darajaga",
      ],
      correct: 1,
      explanation: "Saf nizomiga binoan orqaga burilish doimo CHAP qo'l tomonga (chap yelka orqali) chap oyoq tovonida va o'ng oyoq uchida 180° ga burilib bajariladi.",
      mnemonic: "Orqaga burilish = CHAP yelka orqali 180°.",
    },
    {
      id: 'demo_chqbt_5',
      q: "Aholini favqulodda vaziyatlardan ogohlantirishdagi « Barcha diqqatiga! » sirenasi chalinganda fuqaroning birinchi to'g'ri harakati nima?",
      opts: [
        "Darhol ko'chaga yugurib chiqib, transportga o'tirish",
        "Televizor, radio yoki rasmiy xabar kanallarini yoqib, FVV ko'rsatmasini tinglash",
        "Barcha eshik va derazalarni ochib qo'yish",
        "Sirena to'xtaguncha hech qanday axborot tinglamaslik",
      ],
      correct: 1,
      explanation: "«Barcha diqqatiga!» tovushli signali yangraganda sarosimaga tushmasdan rasmiy axborot vositalari (TV, radio, FVV SMS/rasmiy xabari) orqali vaziyat turi va harakat yo'riqnomasini eshitish shart.",
      mnemonic: "Sirena = «Barcha diqqatiga!» -> Rasmiy FVV xabarini tingla.",
    },
  ],
};

/**
 * 5 savollik demo natijasini 100 ballik VM 572 Toifa shkalasiga proyeksiyalaydi
 * va maqsadli ustama (ROI) raqamlarini qaytaradi.
 */
export function estimateDemoOutcome(correctCount, total = 5) {
  const safeTotal = Math.max(1, Number(total) || 5);
  const safeCorrect = Math.max(0, Math.min(safeTotal, Number(correctCount) || 0));
  const projected100 = Math.round((safeCorrect / safeTotal) * 100);

  let tierLabel = "Tayyorgarlik talab etiladi (<56 ball)";
  let color = 'var(--amber)';
  if (projected100 >= 86) {
    tierLabel = 'Oliy malaka toifasi darajasi (86+ ball)';
    color = 'var(--green)';
  } else if (projected100 >= 70) {
    tierLabel = 'Birinchi malaka toifasi darajasi (70–85 ball)';
    color = 'var(--accent)';
  } else if (projected100 >= 56) {
    tierLabel = 'Ikkinchi malaka toifasi darajasi (56–69 ball)';
    color = 'var(--amber)';
  }

  const oliyMonthly = TOIFA_SALARY.gains.oliy || 1412147;
  const firstMonthly = TOIFA_SALARY.gains['1-toifa'] || 923245;

  return {
    correct: safeCorrect,
    total: safeTotal,
    projected100,
    tierLabel,
    color,
    oliyMonthly,
    oliyYearly: oliyMonthly * 12,
    firstMonthly,
    firstYearly: firstMonthly * 12,
  };
}
