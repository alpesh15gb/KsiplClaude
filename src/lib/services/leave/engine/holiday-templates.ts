// State-wise holiday calendar templates an HR admin starts from (one calendar
// per state/UT). Dates were researched in Dec 2026 from public 2026 holiday
// lists: the central government gazetted + restricted list (DoPT / DFE PDF) and
// state lists as reported by state notifications, ClearTax, greytHR, Simpliance,
// codeforbanks and news reports. Lunar and Islamic dates are tentative (moon
// sighting) and state lists sometimes differ from the central list by a day.
// HR MUST confirm every date against the state's own notification before
// publishing a calendar. Rows marked `// check:` had disagreeing sources.
import type { ISODate } from "./dates";

export type HolidayTemplateType = "NATIONAL" | "STATE" | "FESTIVAL" | "COMPANY" | "OPTIONAL";
export type HolidayTemplateRow = {
  date: ISODate;
  name: string;
  type: HolidayTemplateType;
  /** Same date every year (e.g. 26 Jan, 1 May Maharashtra Day). */
  fixed: boolean;
};

/** National holidays every calendar must have (26 Jan, 15 Aug, 2 Oct), keyed by MM-DD */
export const NATIONAL_FIXED: { mmdd: string; name: string }[] = [
  { mmdd: "01-26", name: "Republic Day" },
  { mmdd: "08-15", name: "Independence Day" },
  { mmdd: "10-02", name: "Gandhi Jayanti" },
];

/** Years whose moving (lunar) dates were researched. */
export const TEMPLATE_YEARS: number[] = [2026];

/**
 * Minimum paid national + festival holidays a year under the state's
 * Industrial Establishments (National & Festival Holidays) / Shops &
 * Establishments law, where known. Absent = not researched.
 */
export const STATE_MIN_HOLIDAYS: Record<string, number> = {
  KA: 10, // 5 national (26 Jan, 1 May, 15 Aug, 2 Oct, 1 Nov) + 5 festival
  KL: 13, // 4 national + 9 festival
  TN: 9, // 4 national + 5 festival
  MH: 8, // shops & establishments (10+ workers)
  GJ: 8, // shops & establishments (20+ workers)
  TG: 8,
  UP: 8, // shops; factories 3
  DL: 3, // shops; factories 7
};

type Row = HolidayTemplateRow;
type T = HolidayTemplateType;

const BASE_YEAR = "2026";
const r = (mmdd: string, name: string, type: T = "FESTIVAL", fixed = false): Row => ({
  date: `${BASE_YEAR}-${mmdd}`,
  name,
  type,
  fixed,
});
const fx = (mmdd: string, name: string, type: T = "STATE"): Row => r(mmdd, name, type, true);
const named = (row: Row, name: string): Row => ({ ...row, name });

// ---- National (fixed) ----
const NAT: Row[] = NATIONAL_FIXED.map((n) => fx(n.mmdd, n.name, "NATIONAL"));

// ---- Shared 2026 dates (central gazetted list unless noted) ----
const NEW_YEAR = fx("01-01", "New Year's Day", "FESTIVAL");
const LOHRI = r("01-13", "Lohri");
const MAKAR = r("01-14", "Makar Sankranti"); // central RH; South/AP/TG/KA lists use 15 Jan
const SANKRANTI_15 = r("01-15", "Makara Sankranti / Pongal", "STATE");
const VASANT = r("01-23", "Vasant Panchami / Saraswati Puja");
const GURU_RAVIDAS = r("02-01", "Guru Ravidas Jayanti", "STATE");
const SHIVRATRI = r("02-15", "Maha Shivaratri");
// Holika Dahan (3 Mar) is a central restricted holiday; no state template lists it, so it is left out.
const HOLI = r("03-04", "Holi"); // central gazetted; check: MH/UP/DL/AP/TG/RJ/BR/JH lists say 3 Mar
const UGADI = r("03-19", "Ugadi", "STATE");
const EID_FITR = r("03-21", "Id-ul-Fitr (Ramzan)"); // check: moon sighting; KL/AP/SK lists say 20 Mar
const RAM_NAVAMI = r("03-26", "Ram Navami"); // check: MH/AP/TG/KA/GJ/UP/OR lists say 27 Mar
const MAHAVIR = r("03-31", "Mahavir Jayanti");
const GOOD_FRIDAY = r("04-03", "Good Friday");
const AMBEDKAR = fx("04-14", "Dr. B.R. Ambedkar Jayanti");
const BAISAKHI = fx("04-14", "Baisakhi / Dr. B.R. Ambedkar Jayanti");
const MAY_DAY = fx("05-01", "May Day (Labour Day)");
const BUDDHA = r("05-01", "Buddha Purnima");
const BAKRID = r("05-27", "Id-ul-Zuha (Bakrid)"); // check: MH/KA/TN/RJ/BR lists say 28 May
const MUHARRAM = r("06-26", "Muharram");
const RATH = r("07-16", "Rath Yatra");
const MILAD = r("08-26", "Id-e-Milad (Milad-un-Nabi)"); // check: some lists say 25 Aug
const ONAM = r("08-26", "Thiruvonam", "STATE");
const RAKHI = r("08-28", "Raksha Bandhan");
const JANMASHTAMI = r("09-04", "Janmashtami");
const GANESH = r("09-14", "Ganesh Chaturthi");
const KARMA = r("09-22", "Karma Puja", "STATE");
const MAHA_SAPTAMI = r("10-18", "Durga Puja (Maha Saptami)");
const MAHA_ASHTAMI = r("10-19", "Durga Puja (Maha Ashtami)");
const MAHA_NAVAMI = r("10-20", "Durga Puja (Maha Navami)");
const DUSSEHRA = r("10-20", "Dussehra (Vijaya Dashami)"); // check: KA/KL/MH/UP/WB/AS/JH lists put Vijaya Dashami on 21 Oct
const VIJAYA_DASHAMI_21 = r("10-21", "Vijaya Dashami"); // state lists; central has 20 Oct
const VALMIKI = r("10-26", "Maharishi Valmiki Jayanti");
const KARVA = r("10-29", "Karva Chauth");
const DIWALI = r("11-08", "Diwali (Deepavali)");
const GOVARDHAN = r("11-09", "Govardhan Puja");
const BALIPRATIPADA = r("11-10", "Diwali (Balipratipada)"); // check: some lists use 9 Nov
const BHAI_DOOJ = r("11-11", "Bhai Dooj");
const CHHATH = r("11-15", "Chhath Puja");
const CHHATH_2 = r("11-16", "Chhath Puja (Usha Arghya)");
const GURU_NANAK = r("11-24", "Guru Nanak Jayanti");
const CHRISTMAS_EVE = fx("12-24", "Christmas Eve", "FESTIVAL");
const CHRISTMAS = fx("12-25", "Christmas", "FESTIVAL");
const CHRISTMAS_26 = fx("12-26", "Christmas Holiday", "FESTIVAL");
const NEW_YEAR_EVE = fx("12-31", "New Year's Eve", "FESTIVAL");

/** National rows + main holidays + optional (restricted) holidays. */
function S(main: Row[], optional: Row[]): Row[] {
  return [...NAT, ...main, ...optional.map((o) => ({ ...o, type: "OPTIONAL" as T }))];
}

const TN_CORE = [
  named(SANKRANTI_15, "Pongal"),
  r("01-16", "Thiruvalluvar Day", "STATE"),
  fx("04-14", "Tamil New Year (Puthandu) / Dr. B.R. Ambedkar Jayanti"),
  r("09-14", "Vinayakar Chathurthi"),
  r("10-19", "Ayudha Pooja", "STATE"), // TN list; check: KA list 20 Oct
  r("10-20", "Vijaya Dasami"),
  named(DIWALI, "Deepavali"),
];

/** 2026 templates by state/UT code. */
const DATA_2026: Record<string, Row[]> = {
  AN: S(
    [HOLI, EID_FITR, RAM_NAVAMI, GOOD_FRIDAY, BAKRID, JANMASHTAMI, DUSSEHRA, DIWALI, GURU_NANAK, CHRISTMAS],
    [NEW_YEAR, MAKAR, MAHA_ASHTAMI, ONAM, CHHATH]
  ),
  AP: S(
    [
      r("01-14", "Bhogi", "STATE"), SANKRANTI_15, r("01-16", "Kanuma", "STATE"), UGADI, EID_FITR,
      RAM_NAVAMI, AMBEDKAR, r("09-14", "Vinayaka Chavithi"), DUSSEHRA, DIWALI, CHRISTMAS,
    ],
    [NEW_YEAR, SHIVRATRI, GOOD_FRIDAY, r("08-21", "Varalakshmi Vratham"), BAKRID]
  ),
  AR: S(
    // Arunachal tribal festivals are observed on fixed dates by convention.
    [
      fx("02-20", "Arunachal Statehood Day"), fx("02-26", "Nyokum Yullo"), GOOD_FRIDAY, fx("04-05", "Mopin"),
      fx("07-05", "Dree Festival"), fx("09-01", "Solung"), DUSSEHRA, DIWALI, CHRISTMAS,
    ],
    [NEW_YEAR, fx("01-06", "Si-Donyi"), r("02-18", "Losar"), HOLI, EID_FITR]
  ),
  AS: S(
    [
      r("01-14", "Magh Bihu", "STATE"), r("01-15", "Magh Bihu (2nd day)", "STATE"), EID_FITR,
      r("04-15", "Bohag Bihu", "STATE"), r("04-16", "Bohag Bihu (2nd day)", "STATE"),
      MAHA_ASHTAMI, MAHA_NAVAMI, VIJAYA_DASHAMI_21, named(DIWALI, "Kali Puja / Diwali"), CHRISTMAS,
    ],
    [NEW_YEAR, r("03-03", "Dol Jatra"), BAKRID, fx("12-02", "Asom Divas"), JANMASHTAMI, BHAI_DOOJ]
  ),
  BR: S(
    [
      MAKAR, named(VASANT, "Saraswati Puja"), HOLI, EID_FITR, RAM_NAVAMI, MAHA_ASHTAMI, DUSSEHRA,
      DIWALI, named(CHHATH, "Chhath Puja (Sandhya Arghya)"), CHHATH_2, CHRISTMAS,
    ],
    [NEW_YEAR, fx("01-24", "Karpoori Thakur Jayanti"), fx("03-22", "Bihar Diwas"), RAKHI, named(BHAI_DOOJ, "Bhai Dooj / Chitragupta Puja"), JANMASHTAMI]
  ),
  CH: S(
    [HOLI, EID_FITR, RAM_NAVAMI, BAISAKHI, JANMASHTAMI, DUSSEHRA, DIWALI, GOVARDHAN, GURU_NANAK, CHRISTMAS],
    [NEW_YEAR, LOHRI, RAKHI, KARVA, VALMIKI]
  ),
  CT: S(
    [
      HOLI, EID_FITR, r("08-12", "Hareli", "STATE"), RAKHI, JANMASHTAMI, DUSSEHRA,
      fx("11-01", "Chhattisgarh Rajyotsava"), DIWALI, GOVARDHAN, CHRISTMAS, fx("12-18", "Guru Ghasidas Jayanti"),
    ],
    [NEW_YEAR, MAKAR, RAM_NAVAMI, r("09-14", "Hartalika Teej"), BHAI_DOOJ]
  ),
  DH: S(
    [
      HOLI, EID_FITR, GOOD_FRIDAY, fx("08-02", "Dadra & Nagar Haveli Liberation Day"), RAKHI, JANMASHTAMI,
      DUSSEHRA, DIWALI, r("11-10", "Gujarati New Year (Bestu Varas)"), fx("12-19", "Daman & Diu Liberation Day"), CHRISTMAS,
    ],
    [NEW_YEAR, MAKAR, GANESH, named(BHAI_DOOJ, "Bhai Beej"), r("10-11", "Navratri (Ghatasthapana)")]
  ),
  DL: S(
    [HOLI, EID_FITR, RAM_NAVAMI, RAKHI, JANMASHTAMI, DUSSEHRA, DIWALI, GOVARDHAN, GURU_NANAK, CHRISTMAS],
    [NEW_YEAR, MAKAR, SHIVRATRI, KARVA, BHAI_DOOJ, CHHATH]
  ),
  GA: S(
    [
      HOLI, GOOD_FRIDAY, EID_FITR, GANESH, r("09-15", "Ganesh Chaturthi (2nd day)"), DUSSEHRA,
      named(DIWALI, "Narak Chaturdashi (Diwali)"), fx("12-03", "Feast of St. Francis Xavier"),
      fx("12-19", "Goa Liberation Day"), CHRISTMAS,
    ],
    [NEW_YEAR, SHIVRATRI, fx("05-30", "Goa Statehood Day"), BAKRID, CHRISTMAS_EVE, JANMASHTAMI]
  ),
  GJ: S(
    [
      r("01-14", "Uttarayan (Makar Sankranti)", "STATE"), named(HOLI, "Dhuleti (Holi)"), EID_FITR,
      fx("05-01", "Gujarat Day"), RAKHI, JANMASHTAMI, DUSSEHRA, fx("10-31", "Sardar Vallabhbhai Patel Jayanti"),
      DIWALI, r("11-10", "Gujarati New Year (Bestu Varas)", "STATE"), named(BHAI_DOOJ, "Bhai Beej"), CHRISTMAS,
    ],
    [NEW_YEAR, SHIVRATRI, RAM_NAVAMI, MAHAVIR, BAKRID, r("10-11", "Navratri (Ghatasthapana)")]
  ),
  HP: S(
    [
      SHIVRATRI, HOLI, BAISAKHI, fx("04-15", "Himachal Day"), RAKHI, JANMASHTAMI, DUSSEHRA, DIWALI,
      GURU_NANAK, CHRISTMAS,
    ],
    [NEW_YEAR, LOHRI, EID_FITR, KARVA, BHAI_DOOJ]
  ),
  HR: S(
    [
      HOLI, EID_FITR, BAISAKHI, RAKHI, JANMASHTAMI, DUSSEHRA, fx("11-01", "Haryana Day"), DIWALI,
      named(GOVARDHAN, "Govardhan Puja / Vishwakarma Day"), GURU_NANAK, CHRISTMAS,
    ],
    [NEW_YEAR, LOHRI, SHIVRATRI, KARVA, BHAI_DOOJ, CHHATH]
  ),
  JH: S(
    [
      HOLI, named(EID_FITR, "Id-ul-Fitr / Sarhul"), RAM_NAVAMI, JANMASHTAMI, KARMA, MAHA_ASHTAMI, DUSSEHRA,
      DIWALI, fx("11-15", "Jharkhand Foundation Day / Birsa Munda Jayanti"), CHHATH, CHHATH_2, CHRISTMAS,
    ],
    [NEW_YEAR, named(MAKAR, "Makar Sankranti (Tusu)"), RAKHI, BAKRID, BHAI_DOOJ]
  ),
  JK: S(
    [
      HOLI, named(EID_FITR, "Id-ul-Fitr / Nauroz"), BAISAKHI, BAKRID, MILAD, JANMASHTAMI,
      fx("09-23", "Maharaja Hari Singh Jayanti"), DUSSEHRA, fx("10-26", "Accession Day"), DIWALI, CHRISTMAS,
    ],
    [NEW_YEAR, LOHRI, SHIVRATRI, MUHARRAM, GURU_NANAK, RAKHI]
  ),
  KA: S(
    [
      named(SANKRANTI_15, "Makara Sankranti"), UGADI, EID_FITR, MAY_DAY, r("04-20", "Basava Jayanti", "STATE"),
      named(GANESH, "Varasiddhi Vinayaka Vrata (Ganesh Chaturthi)"), r("10-20", "Mahanavami / Ayudha Puja", "STATE"),
      VIJAYA_DASHAMI_21, fx("11-01", "Kannada Rajyotsava"), named(BALIPRATIPADA, "Balipadyami (Deepavali)"), CHRISTMAS,
    ],
    [NEW_YEAR, GOOD_FRIDAY, r("08-21", "Varamahalakshmi Vrata"), BAKRID, r("11-27", "Kanakadasa Jayanti")]
  ),
  KL: S(
    [
      EID_FITR, GOOD_FRIDAY, r("04-14", "Vishu", "STATE"), // check: KL list also has 15 Apr
      MAY_DAY, r("08-25", "First Onam (Uthradom)", "STATE"), ONAM, r("10-20", "Maha Navami"),
      VIJAYA_DASHAMI_21, DIWALI, CHRISTMAS,
    ],
    [NEW_YEAR, BAKRID, r("08-27", "Third Onam"), r("08-28", "Sree Narayana Guru Jayanthi"), JANMASHTAMI, MUHARRAM]
  ),
  LA: S(
    [
      HOLI, EID_FITR, named(BUDDHA, "Buddha Purnima"), BAKRID, r("06-24", "Hemis Tsechu", "STATE"), MUHARRAM,
      DUSSEHRA, DIWALI, CHRISTMAS, r("12-09", "Losar (Ladakhi New Year)", "STATE"),
    ],
    [NEW_YEAR, SHIVRATRI, BAISAKHI, MILAD, JANMASHTAMI, GURU_NANAK]
  ),
  LD: S(
    [
      EID_FITR, r("03-22", "Id-ul-Fitr (2nd day)"), // check: moon sighting
      GOOD_FRIDAY, BAKRID, MUHARRAM, MILAD, DIWALI, fx("11-01", "Lakshadweep Day"), CHRISTMAS,
    ],
    [NEW_YEAR, r("01-03", "Hazrat Ali's Birthday"), JANMASHTAMI, DUSSEHRA, CHRISTMAS_EVE]
  ),
  MH: S(
    [
      fx("02-19", "Chhatrapati Shivaji Maharaj Jayanti"), HOLI, // check: MH list says Holi 3 Mar
      named(UGADI, "Gudi Padwa"), EID_FITR, AMBEDKAR, fx("05-01", "Maharashtra Day"), GANESH, DUSSEHRA,
      named(DIWALI, "Diwali (Lakshmi Puja)"), BALIPRATIPADA, CHRISTMAS,
    ],
    [NEW_YEAR, MAKAR, SHIVRATRI, RAKHI, BAKRID, named(BHAI_DOOJ, "Bhaubeej")]
  ),
  ML: S(
    [
      named(NEW_YEAR, "New Year's Day"), GOOD_FRIDAY, r("07-09", "Behdienkhlam", "STATE"),
      fx("07-17", "U Tirot Sing Day"), r("10-20", "Durga Puja (Maha Dashami)"), DIWALI,
      r("11-13", "Wangala Festival", "STATE"), r("11-23", "Seng Kut Snem", "STATE"), CHRISTMAS_EVE, CHRISTMAS,
    ],
    [HOLI, EID_FITR, fx("01-21", "Meghalaya Statehood Day"), BAKRID, fx("12-18", "U Soso Tham Day"), fx("12-30", "U Kiang Nongbah Day")]
  ),
  MN: S(
    [
      fx("01-21", "Manipur Statehood Day"), named(HOLI, "Yaoshang (Holi)"), EID_FITR, GOOD_FRIDAY,
      named(RATH, "Kang (Rath Yatra)"), fx("08-13", "Patriots' Day"), JANMASHTAMI, DUSSEHRA,
      fx("11-01", "Kut Festival"), DIWALI, CHRISTMAS,
    ],
    [NEW_YEAR, BAKRID, MILAD, CHRISTMAS_EVE, GURU_NANAK]
  ),
  MP: S(
    [
      HOLI, EID_FITR, RAM_NAVAMI, RAKHI, JANMASHTAMI, DUSSEHRA, fx("11-01", "Madhya Pradesh Sthapana Diwas"),
      DIWALI, GOVARDHAN, BHAI_DOOJ, CHRISTMAS,
    ],
    [NEW_YEAR, MAKAR, SHIVRATRI, MAHAVIR, BAKRID]
  ),
  MZ: S(
    [
      NEW_YEAR, fx("02-20", "Mizoram State Day"), r("03-06", "Chapchar Kut", "STATE"), // check: first Friday of March
      GOOD_FRIDAY, fx("06-15", "YMA Day"), fx("06-30", "Remna Ni"), CHRISTMAS_EVE, CHRISTMAS, CHRISTMAS_26, NEW_YEAR_EVE,
    ],
    [EID_FITR, BAKRID, DUSSEHRA, DIWALI, GURU_NANAK]
  ),
  NL: S(
    [
      NEW_YEAR, HOLI, GOOD_FRIDAY, DUSSEHRA, DIWALI, fx("12-01", "Nagaland Statehood Day"),
      CHRISTMAS_EVE, CHRISTMAS, CHRISTMAS_26, NEW_YEAR_EVE,
    ],
    [EID_FITR, BAKRID, JANMASHTAMI, GURU_NANAK, fx("02-25", "Sekrenyi")]
  ),
  OR: S(
    [
      HOLI, fx("04-01", "Utkal Divas (Odisha Day)"), fx("04-14", "Maha Vishuba Sankranti / Dr. B.R. Ambedkar Jayanti"),
      r("06-15", "Raja Sankranti", "STATE"), named(RATH, "Ratha Yatra"), r("09-15", "Nuakhai", "STATE"),
      r("10-19", "Maha Navami"), DUSSEHRA, DIWALI, CHRISTMAS, // OR list: Saptami 17 Oct, Navami 19 Oct, Dashami 20 Oct
    ],
    [NEW_YEAR, MAKAR, r("03-03", "Dola Purnima"), GANESH, EID_FITR]
  ),
  PB: S(
    [
      LOHRI, GURU_RAVIDAS, HOLI, BAISAKHI, r("06-18", "Martyrdom Day of Sri Guru Arjan Dev Ji", "STATE"),
      JANMASHTAMI, DUSSEHRA, DIWALI, named(GURU_NANAK, "Gurpurab of Sri Guru Nanak Dev Ji"), CHRISTMAS,
    ],
    // check: central RH lists Guru Tegh Bahadur martyrdom on 24 Nov; Punjab list 14 Dec
    [NEW_YEAR, EID_FITR, KARVA, VALMIKI, r("12-14", "Martyrdom Day of Sri Guru Tegh Bahadur Ji")]
  ),
  PY: S(
    [
      named(SANKRANTI_15, "Pongal"), fx("04-14", "Tamil New Year (Puthandu) / Dr. B.R. Ambedkar Jayanti"),
      EID_FITR, MAY_DAY, fx("08-16", "De Jure Transfer Day"), r("09-14", "Vinayakar Chathurthi"),
      r("10-19", "Ayudha Pooja", "STATE"), r("10-20", "Vijaya Dasami"), fx("11-01", "Puducherry Liberation Day"),
      named(DIWALI, "Deepavali"), CHRISTMAS,
    ],
    [NEW_YEAR, r("01-16", "Thiruvalluvar Day"), GOOD_FRIDAY, BAKRID, MILAD]
  ),
  RJ: S(
    [
      named(HOLI, "Dhulandi (Holi)"), EID_FITR, RAM_NAVAMI, MAHAVIR, RAKHI, JANMASHTAMI, DUSSEHRA, DIWALI,
      GOVARDHAN, BHAI_DOOJ, CHRISTMAS,
    ],
    [NEW_YEAR, MAKAR, SHIVRATRI, r("06-17", "Maharana Pratap Jayanti"), KARVA]
  ),
  SK: S(
    [
      r("01-15", "Maghe Sankranti", "STATE"), r("02-18", "Losar", "STATE"), fx("05-16", "Sikkim State Day"),
      fx("07-13", "Bhanu Jayanti"), MAHA_ASHTAMI, named(DUSSEHRA, "Dasain (Vijaya Dashami)"),
      named(DIWALI, "Tihar (Laxmi Puja)"), named(BHAI_DOOJ, "Tihar (Bhai Tika)"), CHRISTMAS,
    ],
    // check: Saga Dawa date (greytHR lists 4 Jun) — confirm from Sikkim gazette
    [NEW_YEAR, r("01-19", "Sonam Lochhar"), r("06-04", "Saga Dawa"), EID_FITR, GURU_NANAK, r("12-30", "Tamu Lochhar")]
  ),
  TG: S(
    [
      SANKRANTI_15, UGADI, EID_FITR, RAM_NAVAMI, AMBEDKAR, fx("06-02", "Telangana Formation Day"),
      r("08-10", "Bonalu", "STATE"), r("09-14", "Vinayaka Chavithi"), r("10-18", "Saddula Bathukamma", "STATE"),
      DUSSEHRA, DIWALI, CHRISTMAS,
    ],
    [NEW_YEAR, r("01-14", "Bhogi"), SHIVRATRI, GOOD_FRIDAY, BAKRID, r("08-21", "Varalakshmi Vratham")]
  ),
  TN: S(
    [r("01-17", "Uzhavar Thirunal", "STATE"), ...TN_CORE, EID_FITR, MAY_DAY, CHRISTMAS],
    [NEW_YEAR, GOOD_FRIDAY, r("02-01", "Thai Poosam"), BAKRID, MILAD, JANMASHTAMI]
  ),
  TR: S(
    [
      fx("01-21", "Tripura Statehood Day"), r("03-03", "Dol Jatra (Holi)"), EID_FITR,
      r("04-15", "Bengali New Year (Poila Baisakh)", "STATE"), MAHA_SAPTAMI, MAHA_ASHTAMI, MAHA_NAVAMI,
      VIJAYA_DASHAMI_21, DIWALI, CHRISTMAS, // check: Tripura also lists 17 Oct as Saptami
    ],
    [NEW_YEAR, GOOD_FRIDAY, r("10-25", "Lakshmi Puja"), BAKRID, BHAI_DOOJ, fx("01-23", "Netaji Jayanti")]
  ),
  UP: S(
    [HOLI, EID_FITR, RAM_NAVAMI, RAKHI, JANMASHTAMI, DUSSEHRA, DIWALI, GOVARDHAN, BHAI_DOOJ, CHRISTMAS],
    [NEW_YEAR, MAKAR, SHIVRATRI, BAKRID, KARVA, CHHATH]
  ),
  UT: S(
    [
      HOLI, EID_FITR, RAM_NAVAMI, RAKHI, JANMASHTAMI, DUSSEHRA, DIWALI, fx("11-09", "Uttarakhand Foundation Day"),
      GURU_NANAK, CHRISTMAS,
    ],
    [NEW_YEAR, MAKAR, SHIVRATRI, BHAI_DOOJ, KARVA]
  ),
  WB: S(
    [
      fx("01-23", "Netaji Jayanti / Saraswati Puja"), r("03-03", "Doljatra (Holi)"), EID_FITR,
      r("04-15", "Bengali New Year (Poila Baisakh)", "STATE"), named(MAY_DAY, "May Day / Buddha Purnima"),
      MAHA_SAPTAMI, MAHA_ASHTAMI, MAHA_NAVAMI, VIJAYA_DASHAMI_21, named(DIWALI, "Kali Puja / Diwali"), CHRISTMAS,
    ],
    [NEW_YEAR, GOOD_FRIDAY, r("05-09", "Rabindra Jayanti"), RATH, r("10-25", "Lakshmi Puja"), named(BHAI_DOOJ, "Bhai Phota")]
  ),
};

const PRIORITY: Record<T, number> = { NATIONAL: 5, STATE: 4, FESTIVAL: 3, COMPANY: 2, OPTIONAL: 1 };

/** Sort by date; rows on the same date merge (names joined, strongest type kept). */
function normalize(rows: Row[]): Row[] {
  const byDate = new Map<string, Row>();
  for (const row of rows) {
    const prev = byDate.get(row.date);
    if (!prev) {
      byDate.set(row.date, { ...row });
      continue;
    }
    const names = prev.name.split(" / ");
    const extra = row.name.split(" / ").filter((n) => !names.includes(n));
    const strongest = PRIORITY[row.type] > PRIORITY[prev.type] ? row.type : prev.type;
    byDate.set(row.date, {
      date: row.date,
      name: [...names, ...extra].join(" / "),
      type: strongest,
      fixed: prev.fixed && row.fixed,
    });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** True when the row falls on the same date every year. */
export function isFixed(row: HolidayTemplateRow): boolean {
  return row.fixed;
}

/**
 * Template rows for one state code and year; always includes the 3 national
 * holidays. For a year outside TEMPLATE_YEARS, moving rows keep their 2026
 * month-day (fixed=false) and the caller should mark them "date to confirm".
 * Unknown state codes get the national holidays only.
 */
export function holidayTemplate(stateCode: string, year: number): HolidayTemplateRow[] {
  const base = DATA_2026[stateCode.toUpperCase()] ?? NAT;
  const y = String(year).padStart(4, "0");
  const rows = TEMPLATE_YEARS.includes(year) ? base : base.map((row) => ({ ...row, date: `${y}${row.date.slice(4)}` }));
  return normalize(rows);
}
