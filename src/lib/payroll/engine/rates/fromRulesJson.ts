// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * Adapter: researched payroll-rates.json (hrms/docs) -> normalised StatutoryRates.
 *
 * The research file stores most values once (with a source and confidence) and a
 * few histories (PF ceiling, West Bengal PT, Haryana LWF cap). This adapter turns
 * each into versioned lists so the engine always resolves by date.
 */
import type {
  BonusParams,
  ComponentDef,
  EsiParams,
  GratuityParams,
  IncomeTaxParams,
  LabourCodeClass,
  LwfShare,
  LwfStateParams,
  OvertimeParams,
  PfParams,
  PtSlab,
  PtStateParams,
  StatutoryRates,
  TaxSlab,
  Versions,
  WageDefinitionParams,
} from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

const LAW_START = '2025-11-21'; // Labour Codes in force

/** Customary deduction months for half-yearly PT (rules doc B3; Puducherry per GO 24/2017 is quarterly, verify). */
export const HALF_YEARLY_PT_MONTHS: Record<string, number[]> = { TN: [9, 3], KL: [8, 2], PY: [9, 3] };

function isUnconfirmed(conf: unknown): boolean {
  return typeof conf === 'string' && !/^confirmed-official/.test(conf);
}

function ptSlab(s: Json): PtSlab {
  const out: PtSlab = { min: s.min ?? 0, max: s.max ?? null, amount: s.amount ?? 0 };
  if (s.february_amount != null) out.februaryAmount = s.february_amount;
  if (s.last_month_amount != null) out.lastMonthAmount = s.last_month_amount;
  if (s.monthly_instalment != null) out.monthlyInstalment = s.monthly_instalment;
  if (s.condition) out.condition = s.condition;
  return out;
}

function lwfShare(x: Json): LwfShare {
  if (!x) return { type: 'none' };
  switch (x.type) {
    case 'fixed':
      return { type: 'fixed', amount: x.amount };
    case 'percent':
      return { type: 'percent', rate: x.rate, cap: x.cap ?? Infinity };
    case 'multiple_of_employee':
      return { type: 'multiple_of_employee', multiplier: x.multiplier, cap: x.cap ?? Infinity };
    default:
      return { type: 'none' };
  }
}

function taxSlabs(list: Json[]): TaxSlab[] {
  return list.map((s) => ({ min: s.min, max: s.max ?? null, rate: s.rate }));
}

function buildPf(pf: Json): Versions<PfParams> {
  const base: Omit<PfParams, 'wageCeiling' | 'epsWageCeiling' | 'edliWageCeiling'> = {
    employeeRate: pf.employee_rate.value,
    employerRate: pf.employer_rate.value,
    reducedRate: pf.reduced_rate?.value ?? 0.1,
    epsRate: pf.eps_rate.value,
    edliRate: pf.edli_rate.value,
    adminChargeRate: pf.admin_charge_rate.value,
    adminChargeMin: pf.admin_charge_min?.value ?? 500,
    adminChargeMinNoMember: pf.admin_charge_min_no_contributing_member?.value ?? 75,
    edliAdminRate: pf.edli_admin_charge_rate?.value ?? 0,
    epsAgeLimit: pf.eligibility?.eps_age_limit ?? 58,
    govtEpsSubsidyRate: pf.govt_eps_subsidy?.rate,
    govtEpsSubsidyWageCap: pf.govt_eps_subsidy?.wage_cap,
  };
  return (pf.wage_ceiling_history as Json[]).map((h) => ({
    ...base,
    wageCeiling: h.value,
    epsWageCeiling: h.value,
    edliWageCeiling: h.value,
    effectiveFrom: h.from,
    effectiveTo: h.to ?? null,
    source: h.basis ?? h.note,
    confidence: h.confidence,
  }));
}

function buildEsi(e: Json): Versions<EsiParams> {
  return [
    {
      employeeRate: e.employee_rate,
      employerRate: e.employer_rate,
      wageCeiling: e.wage_ceiling,
      wageCeilingDisabled: e.wage_ceiling_disabled,
      lowWageDailyThreshold: e.low_wage_daily_threshold,
      avgDailyWageDivisorMonthly: e.average_daily_wage_divisor?.monthly ?? 26,
      effectiveFrom: e.wage_ceiling_effective_from ?? '2017-01-01',
      effectiveTo: null,
      confidence: e.wage_ceiling_confidence,
    },
  ];
}

function buildPt(pt: Json): { states: Record<string, Versions<PtStateParams>>; none: string[] } {
  const states: Record<string, Versions<PtStateParams>> = {};
  for (const [code, v] of Object.entries<Json>(pt)) {
    if (code.startsWith('_') || !v || typeof v !== 'object' || Array.isArray(v) || !v.period || !(v.slabs || v.rate_versions)) continue;
    const common = {
      state: code,
      name: v.name,
      period: v.period,
      annualCap: v.annual_cap ?? 2500,
      unconfirmed: isUnconfirmed(v.confidence),
      onlyIncomeTaxPayees: code === 'PB',
      deductionMonths: v.period === 'half_yearly' ? HALF_YEARLY_PT_MONTHS[code] ?? [9, 3] : undefined,
      femaleSlabs: Array.isArray(v.gender_rules?.female) ? v.gender_rules.female.map(ptSlab) : undefined,
      notes: v.deduction_rule ?? v.engine_rule ?? v.half_year_test ?? undefined,
    } satisfies Omit<PtStateParams, 'slabs'>;
    if (Array.isArray(v.rate_versions)) {
      states[code] = v.rate_versions.map((rv: Json) => ({
        ...common,
        slabs: rv.slabs.map(ptSlab),
        effectiveFrom: rv.from,
        effectiveTo: rv.to ?? null,
        confidence: v.confidence,
      }));
    } else {
      states[code] = [
        { ...common, slabs: v.slabs.map(ptSlab), effectiveFrom: '2000-01-01', effectiveTo: null, confidence: v.confidence },
      ];
    }
  }
  return { states, none: pt.no_pt_states ?? [] };
}

function buildLwf(lwf: Json): Record<string, Versions<LwfStateParams>> {
  const out: Record<string, Versions<LwfStateParams>> = {};
  for (const [code, v] of Object.entries<Json>(lwf.states)) {
    const base: LwfStateParams = {
      state: code,
      name: v.name,
      frequency: v.frequency,
      deductionMonths: v.deduction_months ?? [],
      employee: lwfShare(v.employee),
      employer: lwfShare(v.employer),
      maxMonthlyWage: v.eligibility?.max_monthly_wage ?? null,
      unconfirmed: isUnconfirmed(v.confidence),
    };
    // Haryana: CPI-indexed cap history on the employee share (employer = 2x).
    const capHistory: Json[] | undefined =
      Array.isArray(v.rate_history) && v.rate_history.every((h: Json) => h.from && h.cap != null) ? v.rate_history : undefined;
    if (capHistory && base.employee.type === 'percent') {
      const sorted = [...capHistory].sort((a, b) => (a.from < b.from ? -1 : 1));
      out[code] = sorted.map((h, i) => {
        const next = sorted[i + 1];
        const empCap = h.cap;
        const employer: LwfShare =
          base.employer.type === 'multiple_of_employee'
            ? { ...base.employer, cap: empCap * base.employer.multiplier }
            : base.employer;
        return {
          ...base,
          employee: { ...(base.employee as Extract<LwfShare, { type: 'percent' }>), cap: empCap },
          employer,
          effectiveFrom: h.from,
          effectiveTo: next ? dayBefore(next.from) : null,
          confidence: v.confidence,
        };
      });
    } else if (Array.isArray(v.rate_history) && v.rate_history.length > 1 && v.rate_history.every((h: Json) => h.from || h.until)) {
      // Fixed-amount (or wage-slab) histories: MH (slab table to 2024-03-17), WB (employer 15 to 2023), MP (employer 30 to Jan 2026).
      const entries = (v.rate_history as Json[])
        .map((h) => ({ h, from: h.from as string | undefined, until: h.until as string | undefined }))
        .sort((a, b) => ((a.from ?? a.until ?? '') < (b.from ?? b.until ?? '') ? -1 : 1));
      out[code] = entries.map((e, i) => {
        const prev = entries[i - 1];
        const next = entries[i + 1];
        const effectiveFrom = e.from ?? (prev?.until ? dayAfter(prev.until) : '2000-01-01');
        const effectiveTo = e.until ?? (next ? (next.from ? dayBefore(next.from) : null) : null);
        const isLast = !next;
        return {
          ...base,
          employee: isLast ? base.employee : historyShare(e.h, 'employee', base.employee),
          employer: isLast ? base.employer : historyShare(e.h, 'employer', base.employer),
          effectiveFrom,
          effectiveTo,
          confidence: v.confidence,
        };
      });
    } else {
      out[code] = [{ ...base, effectiveFrom: '2000-01-01', effectiveTo: null, confidence: v.confidence }];
    }
  }
  return out;
}

/** One share from a rate_history entry: a fixed amount, or a wage-slab table (`slabs` with min_wage/max_wage). */
function historyShare(h: Json, who: 'employee' | 'employer', fallback: LwfShare): LwfShare {
  if (Array.isArray(h.slabs)) {
    return {
      type: 'slab',
      slabs: (h.slabs as Json[]).map((s) => ({ min: s.min_wage ?? 0, max: s.max_wage ?? null, amount: s[who] ?? 0 })),
    };
  }
  if (typeof h[who] === 'number') return { type: 'fixed', amount: h[who] };
  return fallback;
}

function dayAfter(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function buildIncomeTax(it: Json): Versions<IncomeTaxParams> {
  const nr = it.new_regime;
  const orr = it.old_regime;
  const dl = it.deduction_limits;
  const startYear = Number(String(it.tax_year ?? it.fy ?? '2026-27').slice(0, 4));
  const familyPension = (nr.allowed_deductions as Json[] | undefined)?.find((d) => d.code === 'family_pension')?.max;
  return [
    {
      taxYear: `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`,
      newRegime: {
        slabs: taxSlabs(nr.slabs),
        standardDeduction: nr.standard_deduction,
        rebate: { maxIncome: nr.rebate.max_income, maxRebate: nr.rebate.max_rebate, marginalRelief: !!nr.rebate.marginal_relief },
        surcharge: taxSlabs(nr.surcharge),
        employerNpsPctCap: dl.s124_2_employer_nps_pct_new ?? 0.14,
        familyPensionDeduction: familyPension,
      },
      oldRegime: {
        slabsByAge: {
          below60: taxSlabs(orr.slabs_by_age.below_60),
          age60to80: taxSlabs(orr.slabs_by_age['60_to_80']),
          age80plus: taxSlabs(orr.slabs_by_age['80_plus']),
        },
        standardDeduction: orr.standard_deduction,
        rebate: { maxIncome: orr.rebate.max_income, maxRebate: orr.rebate.max_rebate, marginalRelief: !!orr.rebate.marginal_relief },
        surcharge: taxSlabs(orr.surcharge),
        employerNpsPctCap: dl.s124_1_employer_nps_pct_old?.other ?? 0.1,
      },
      cess: it.cess,
      noPanRate: it.no_pan_rate ?? 0.2,
      hra: {
        metroCities: it.hra.metro_cities,
        metroPct: it.hra.metro_pct,
        nonMetroPct: it.hra.non_metro_pct,
        rentExcessPct: it.hra.rent_excess_over_pct_of_salary,
      },
      deductionLimits: {
        s123_80c: dl.s123_80c_aggregate,
        s124_3_80ccd1b: dl.s124_3_80ccd_1b,
        s126_80d_self: dl.s126_80d.self_family,
        s126_80d_self_senior: dl.s126_80d.self_family_senior,
        s126_80d_parents: dl.s126_80d.parents,
        s126_80d_parents_senior: dl.s126_80d.parents_senior,
        homeLoanInterestSelfOccupied: dl.s22_home_loan_interest_self_occupied,
      },
      exemptions: {
        gratuityMax: it.exemptions.gratuity_max,
        leaveEncashmentMax: it.exemptions.leave_encashment_max,
        retrenchmentMax: it.exemptions.retrenchment_max,
        vrsMax: it.exemptions.vrs_max,
      },
      effectiveFrom: `${startYear}-04-01`,
      effectiveTo: `${startYear + 1}-03-31`,
    },
  ];
}

function buildComponents(ss: Json): ComponentDef[] {
  return (ss.components as Json[]).map((c, i) => ({
    code: c.code,
    name: c.name,
    nameInPayslip: c.name_in_payslip ?? c.name,
    type: c.type,
    labourCodeClass: (c.labour_code_class ?? 'WAGE') as LabourCodeClass,
    labourCodeClassIfExclusion: c.labour_code_class_if_setting_exclusion ?? undefined,
    lcClause: c.lc_exclusion_clause ?? undefined,
    prorate: c.prorate ?? true,
    partOfGross: c.part_of_gross ?? c.type === 'earning',
    ptGross: c.pt_gross === undefined ? c.type === 'earning' : c.pt_gross !== false,
    taxableNew: c.taxable_new === undefined ? true : c.taxable_new !== false,
    taxableOld: c.taxable_old === undefined ? true : c.taxable_old !== false,
    payslipOrder: c.payslip_order ?? 100 + i,
  }));
}

export function fromRulesJson(r: Json): StatutoryRates {
  const pt = buildPt(r.professional_tax);
  const g = r.gratuity;
  const b = r.bonus;
  const ot = r.overtime;
  const wd: WageDefinitionParams = {
    exclusionCapPct: r.wage_definition.exclusion_cap_pct ?? 0.5,
    inKindMaxPct: r.wage_definition.in_kind_max_pct_of_total_wages ?? 0.15,
  };
  const gratuity: GratuityParams = {
    daysPerYear: g.days_per_year,
    divisor: g.divisor,
    minYears: g.min_years,
    minYearsFixedTerm: g.min_years_fixed_term,
    roundingMonths: g.rounding_months,
    ceiling: g.ceiling,
    noMinimumFor: g.no_minimum_for ?? ['death', 'disablement'],
  };
  const bonus: BonusParams = {
    eligibilityWageMax: b.eligibility_wage_max,
    calcWageCeiling: b.calc_wage_ceiling,
    minPct: b.min_pct,
    maxPct: b.max_pct,
    minAmount: b.min_amount,
    minDaysWorked: b.min_days_worked,
  };
  const overtime: OvertimeParams = { multiplier: ot.multiplier ?? 2, hoursPerDay: ot.hours_per_day ?? 8 };
  return {
    version: r._meta?.version ?? 'unknown',
    stateAliases: r._meta?.state_code_aliases ?? {},
    wageDefinition: [{ ...wd, effectiveFrom: LAW_START, effectiveTo: null }],
    pf: buildPf(r.pf),
    esi: buildEsi(r.esi),
    professionalTax: pt.states,
    noPtStates: pt.none,
    lwf: buildLwf(r.lwf),
    noLwfStates: r.lwf.no_lwf_states ?? [],
    incomeTax: buildIncomeTax(r.income_tax),
    gratuity: [{ ...gratuity, effectiveFrom: g.effective_from ?? LAW_START, effectiveTo: null }],
    bonus: [{ ...bonus, effectiveFrom: LAW_START, effectiveTo: null }],
    overtime: [{ ...overtime, effectiveFrom: LAW_START, effectiveTo: null }],
    components: buildComponents(r.salary_structure),
  };
}
