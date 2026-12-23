import * as React from "react";
import Link from "next/link";
import { Mail, Network, Pencil, Phone, Users, Lock, MessageSquareText } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import type { EmployeeProfile as Profile } from "@/lib/services/employees";
import { LABELS, type ActionResult } from "@/lib/services/employee-schemas";
import { formatDate } from "@/lib/utils";
import { EmployeeStatusPill, Section, Facts, Fact, formatAddress, YesNo } from "./people-ui";
import { RevealValue } from "./reveal-button";
import type { AttendanceInfo, EsiCoverageRow } from "@/lib/services/employee-attendance";
import { PF_OPTION_LABELS } from "@/lib/services/employee-schemas";
import { AttendanceFacts, EsiCoveragePanel } from "./attendance-card";

type RevealAction = (employeeId: string, input: { field: "pan" | "bank"; reason?: string }) => Promise<ActionResult<{ value: string }>>;

function AskHr({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-4 flex items-start gap-2 rounded-[6px] bg-subtle px-3 py-2 text-xs text-fg-muted">
      <MessageSquareText className="mt-px size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/**
 * One profile view for everyone. What shows is decided on the server
 * (profileAccess + fieldAccess); hidden groups arrive as null and aren't rendered.
 */
export function EmployeeProfile({
  p,
  revealAction,
  selfEdit,
  backLink,
  attendance,
  esi,
  photoAction,
}: {
  p: Profile;
  /** Attendance facts (deep access only). */
  attendance?: AttendanceInfo | null;
  /** ESI decisions (statutory access only). */
  esi?: { rows: EsiCoverageRow[]; currentPeriod: string; nextPeriod: string } | null;
  revealAction: RevealAction;
  /** /me only: edit buttons for the fields people may change themselves. */
  selfEdit?: { personal?: React.ReactNode; emergency?: React.ReactNode };
  backLink?: React.ReactNode;
  /** HR only: the button that adds or changes the photo. */
  photoAction?: React.ReactNode;
}) {
  const selfMode = !!selfEdit;
  const firstName = p.preferredName ?? p.fullName.split(" ")[0];

  const header = (
    <div className="mb-4 overflow-hidden rounded-[10px] border border-border bg-surface shadow-card lg:mb-6">
      {/* Navy cover band with a soft orange glow; the avatar overlaps it. */}
      <div aria-hidden className="relative h-20 overflow-hidden bg-navy lg:h-24">
        <div className="absolute -top-16 right-8 size-44 rounded-full border-[28px] border-white/5" />
      </div>
      <div className="flex flex-col gap-4 px-4 pb-4 sm:flex-row sm:items-start lg:px-6 lg:pb-6">
      <Avatar name={p.fullName} src={p.photoUrl} size={88} className="relative z-10 -mt-11 ring-4 ring-surface" />
      <div className="min-w-0 flex-1 sm:pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[20px] leading-7 font-semibold lg:text-[22px]">{p.fullName}</h1>
          <EmployeeStatusPill status={p.status} />
        </div>
        <p className="text-sm text-fg-muted">
          {p.preferredName && p.preferredName !== p.fullName.split(" ")[0] ? `Goes by ${p.preferredName} · ` : ""}
          Employee ID <span className="tnum">{p.code}</span>
          {p.work?.biometricCode && p.work.biometricCode !== p.code && (
            <>
              {" · "}Machine ID <span className="tnum">{p.work.biometricCode}</span>
            </>
          )}
        </p>
        <p className="mt-1 text-[15px]">
          {[p.designation, p.department].filter(Boolean).join(" · ") || "—"}
          {p.branch && <span className="text-fg-muted"> · {p.branch}</span>}
        </p>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {p.manager ? (
            <span>
              <span className="text-fg-muted">Reports to </span>
              <Link href={`/people/${p.manager.id}`} className="font-medium text-primary hover:underline">
                {p.manager.name}
              </Link>
            </span>
          ) : (
            <span className="text-fg-muted">No reporting manager</span>
          )}
          {p.directReportsCount > 0 && (
            <span className="inline-flex items-center gap-1">
              <Users className="size-4 text-fg-muted" aria-hidden />
              <span className="tnum">{p.directReportsCount}</span> direct report{p.directReportsCount > 1 ? "s" : ""}
            </span>
          )}
          {p.workEmail && (
            <a href={`mailto:${p.workEmail}`} className="inline-flex items-center gap-1 text-fg-muted hover:text-primary">
              <Mail className="size-4" aria-hidden /> {p.workEmail}
            </a>
          )}
          {p.contact?.mobile && (
            <a href={`tel:+91${p.contact.mobile}`} className="tnum inline-flex items-center gap-1 text-fg-muted hover:text-primary">
              <Phone className="size-4" aria-hidden /> {p.contact.mobile}
            </a>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 sm:flex-col sm:items-end">
        {photoAction}
        {p.canEdit && !selfMode && (
          <Button asChild>
            <Link href={`/people/${p.id}/edit`}>
              <Pencil /> Edit
            </Link>
          </Button>
        )}
        {p.canEdit && selfMode && (
          <Button asChild variant="secondary">
            <Link href={`/people/${p.id}/edit`}>
              <Pencil /> Edit as HR
            </Link>
          </Button>
        )}
        <Button asChild variant="tertiary">
          <Link href={`/org-chart?focus=${p.id}`}>
            <Network /> View in org chart
          </Link>
        </Button>
      </div>
      </div>
    </div>
  );

  // Directory-only view: work contact card, nothing personal.
  if (p.access === "directory") {
    return (
      <div>
        {backLink}
        {header}
        <Section title="Work details">
          <Facts>
            <Fact label="Designation">{p.designation}</Fact>
            <Fact label="Department">{p.department}</Fact>
            <Fact label="Branch or site">{p.branch}</Fact>
            <Fact label="Work email">{p.workEmail && <a className="text-primary hover:underline" href={`mailto:${p.workEmail}`}>{p.workEmail}</a>}</Fact>
            <Fact label="Reports to">{p.manager && <Link className="text-primary hover:underline" href={`/people/${p.manager.id}`}>{p.manager.name}</Link>}</Fact>
          </Facts>
          <p className="mt-4 flex items-center gap-1.5 text-xs text-fg-muted">
            <Lock className="size-3.5" aria-hidden /> Personal details are visible only to {firstName}, HR and the MD.
          </p>
        </Section>
      </div>
    );
  }

  const w = p.work!;
  const tabs: { value: string; label: string; show: boolean }[] = [
    { value: "overview", label: "Overview", show: true },
    { value: "personal", label: "Personal", show: !!p.personal || !!p.contact },
    { value: "statutory", label: "Statutory", show: !!p.statutory },
    { value: "bank", label: "Bank", show: !!p.bank },
    { value: "jobs", label: "Job history", show: !!p.jobHistory },
    { value: "reporting", label: "Reporting history", show: !!p.reportingHistory },
  ];

  return (
    <div>
      {backLink}
      {header}
      <Tabs defaultValue="overview">
        <TabsList aria-label="Profile sections">
          {tabs
            .filter((t) => t.show)
            .map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
        </TabsList>

        <TabsContent value="overview" className="flex flex-col gap-4">
          <Section title="Job">
            <Facts cols={3}>
              <Fact label="Designation">{p.designation}</Fact>
              <Fact label="Department">{p.department}</Fact>
              <Fact label="Branch or site">
                {p.branch}
                {w.branchState && <span className="text-fg-muted"> ({w.branchState})</span>}
              </Fact>
              <Fact label="Legal entity">{w.legalEntity}</Fact>
              <Fact label="Employment type">
                {w.employmentType}
                {w.contractorName && <span className="text-fg-muted"> · via {w.contractorName}</span>}
              </Fact>
              <Fact label="Grade">{w.grade}</Fact>
              <Fact label="Work mode">{LABELS.workMode[w.workMode]}</Fact>
              <Fact label="Cost centre">{w.costCentre}</Fact>
              <Fact label="Machine ID"><span className="tnum">{w.biometricCode}</span></Fact>
            </Facts>
          </Section>
          {attendance && (
            <Section
              title="Attendance"
              action={
                p.canEdit && !selfMode ? (
                  <Link href={`/people/${p.id}/edit`} className="inline-flex min-h-11 items-center px-2 text-sm text-primary hover:underline">
                    Change
                  </Link>
                ) : undefined
              }
            >
              <AttendanceFacts a={attendance} />
            </Section>
          )}
          <Section title="Reporting">
            <Facts>
              <Fact label="Reporting manager">
                {p.manager && (
                  <Link className="text-primary hover:underline" href={`/people/${p.manager.id}`}>
                    {p.manager.name}
                  </Link>
                )}
                {p.manager?.designation && <span className="text-fg-muted"> · {p.manager.designation}</span>}
              </Fact>
              <Fact label="Dotted-line manager">
                {p.dottedManager && (
                  <Link className="text-primary hover:underline" href={`/people/${p.dottedManager.id}`}>
                    {p.dottedManager.name}
                  </Link>
                )}
              </Fact>
              <Fact label="Direct reports">{p.directReportsCount > 0 ? <span className="tnum">{p.directReportsCount}</span> : "None"}</Fact>
            </Facts>
          </Section>
          <Section title="Joining and probation">
            <Facts cols={3}>
              <Fact label="Date of joining">{w.dateOfJoining && formatDate(w.dateOfJoining)}</Fact>
              <Fact label="Probation">{LABELS.probation[w.probationStatus]}</Fact>
              {w.probationStatus === "ON_PROBATION" || w.probationStatus === "EXTENDED" ? (
                <Fact label="Confirmation due">{w.confirmationDueDate && formatDate(w.confirmationDueDate)}</Fact>
              ) : (
                <Fact label="Confirmed on">{w.confirmationDate && formatDate(w.confirmationDate)}</Fact>
              )}
              <Fact label="Notice period">{w.noticeDays != null ? `${w.noticeDays} days` : null}</Fact>
              {w.dateOfExit && <Fact label={p.status === "EXITED" ? "Date of exit" : "Last working day"}>{formatDate(w.dateOfExit)}</Fact>}
              {w.hasLogin !== null && <Fact label="App sign-in">{w.hasLogin ? "Has a login" : "No login yet"}</Fact>}
            </Facts>
          </Section>
        </TabsContent>

        {(p.personal || p.contact) && (
          <TabsContent value="personal" className="flex flex-col gap-4">
            {p.personal && (
              <Section title="Personal details" action={selfEdit?.personal}>
                <Facts cols={3}>
                  <Fact label="Full name (as per PAN)">{p.fullName}</Fact>
                  <Fact label="Preferred name">{p.preferredName}</Fact>
                  <Fact label="Date of birth">{p.personal.dateOfBirth && formatDate(p.personal.dateOfBirth)}</Fact>
                  <Fact label="Gender">{p.personal.gender && LABELS.gender[p.personal.gender]}</Fact>
                  <Fact label="Marital status">{p.personal.maritalStatus && LABELS.marital[p.personal.maritalStatus]}</Fact>
                  <Fact label="Blood group">{p.personal.bloodGroup}</Fact>
                  <Fact label="Nationality">{p.personal.nationality}</Fact>
                  <Fact label="Father's or spouse's name">{p.personal.fatherOrSpouseName}</Fact>
                  {p.personal.disabilityCategory && <Fact label="Disability category">{p.personal.disabilityCategory}</Fact>}
                </Facts>
                {selfMode && <AskHr>To change your name, date of birth, gender or marital status, ask HR to update it for now.</AskHr>}
              </Section>
            )}
            {(p.personal || p.contact) && (
              <Section title="Contact and address">
                <Facts>
                  {p.contact && <Fact label="Mobile"><span className="tnum">{p.contact.mobile}</span></Fact>}
                  {p.contact && <Fact label="Alternate mobile"><span className="tnum">{p.contact.altMobile}</span></Fact>}
                  {p.contact && <Fact label="Personal email">{p.contact.personalEmail}</Fact>}
                  <Fact label="Work email">{p.workEmail}</Fact>
                  {p.contact && <Fact label="WhatsApp updates">{p.contact.whatsappOptIn ? "Yes" : "No"}</Fact>}
                  {p.personal && <Fact label="Current address" className="sm:col-span-2">{formatAddress(p.personal.currentAddress)}</Fact>}
                  {p.personal && <Fact label="Permanent address" className="sm:col-span-2">{formatAddress(p.personal.permanentAddress)}</Fact>}
                </Facts>
                {selfMode && <AskHr>Your mobile number is used for sign-in. To change it or your permanent address, ask HR to update it for now.</AskHr>}
              </Section>
            )}
            {p.contact && (
              <Section title="Emergency contacts" description="Up to 3 people we can call if something happens at work." action={selfEdit?.emergency}>
                {p.contact.emergencyContacts.length === 0 ? (
                  <p className="text-sm text-fg-muted">No emergency contact added yet.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {p.contact.emergencyContacts.map((c) => (
                      <li key={c.id} className="flex min-h-14 items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <div className="truncate font-medium">{c.name}</div>
                          <div className="text-xs text-fg-muted">{c.relationship}</div>
                        </div>
                        <a href={`tel:+91${c.mobile}`} className="tnum inline-flex min-h-11 items-center gap-1 text-sm text-primary">
                          <Phone className="size-4" aria-hidden /> {c.mobile}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            )}
          </TabsContent>
        )}

        {p.statutory && (
          <TabsContent value="statutory">
            <Section title="Statutory IDs" description="PAN is stored encrypted. Only the last 4 digits of Aadhaar are kept.">
              <Facts cols={3}>
                {p.statutory.pan && (
                  <Fact label="PAN">
                    {p.statutory.pan.has ? (
                      p.statutory.pan.canReveal ? (
                        <RevealValue masked={p.statutory.pan.masked} label="PAN" field="pan" employeeId={p.id} isSelf={p.isSelf} revealAction={revealAction} />
                      ) : (
                        <span className="tnum font-mono tracking-wide">{p.statutory.pan.masked}</span>
                      )
                    ) : null}
                  </Fact>
                )}
                {p.statutory.aadhaar !== null && (
                  <Fact label="Aadhaar">{p.statutory.aadhaar !== "—" && <span className="tnum font-mono tracking-wide">{p.statutory.aadhaar}</span>}</Fact>
                )}
                {p.statutory.uan !== undefined && <Fact label="UAN"><span className="tnum">{p.statutory.uan}</span></Fact>}
                {p.statutory.esicIp !== undefined && <Fact label="ESIC IP number"><span className="tnum">{p.statutory.esicIp}</span></Fact>}
                {p.statutory.pfMemberId !== undefined && <Fact label="PF member ID">{p.statutory.pfMemberId}</Fact>}
                {p.statutory.prevPfMemberId !== undefined && <Fact label="Previous PF member ID">{p.statutory.prevPfMemberId}</Fact>}
                <Fact label="Salary paid by">{p.statutory.paymentMode}</Fact>
                <Fact label="Voluntary PF">
                  {p.statutory.vpfPercent != null ? `${p.statutory.vpfPercent}% of PF wages` : p.statutory.vpfAmount != null ? `₹${p.statutory.vpfAmount.toLocaleString("en-IN")} a month` : null}
                </Fact>
                <Fact label="PF"><YesNo value={p.statutory.pfApplicable} /></Fact>
                <Fact label="PF option">{PF_OPTION_LABELS[p.statutory.pfOption]}</Fact>
                <Fact label="Pension (EPS)">{p.statutory.epsMember ? (p.statutory.higherPension ? "Member, higher pension" : "Member") : "Not a member"}</Fact>
                {p.statutory.internationalWorker && <Fact label="International worker">Yes</Fact>}
                <Fact label="ESI"><YesNo value={p.statutory.esiApplicable} /></Fact>
                <Fact label="Professional Tax">
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <YesNo value={p.statutory.ptApplicable} />
                    {p.statutory.ptState && (
                      <span className="text-xs text-fg-muted">
                        {p.statutory.ptState.levies ? `${p.statutory.ptState.name} rules (branch state)` : `${p.statutory.ptState.name} has no PT`}
                      </span>
                    )}
                  </span>
                </Fact>
              </Facts>
              {selfMode && <AskHr>To correct your PAN, UAN or other IDs, ask HR to update them for now. Keep a copy of the document handy.</AskHr>}
            </Section>
            {esi && <EsiCoveragePanel employeeId={p.id} esi={esi} className="mt-4" />}
          </TabsContent>
        )}

        {p.bank && (
          <TabsContent value="bank" className="flex flex-col gap-4">
            <Section title="Salary bank account">
              {p.bank.current ? (
                <Facts cols={3}>
                  <Fact label="Account holder">{p.bank.current.holderName}</Fact>
                  <Fact label="Account number">
                    {p.bank.canReveal ? (
                      <RevealValue masked={p.bank.current.account} label="bank account number" field="bank" employeeId={p.id} isSelf={p.isSelf} revealAction={revealAction} />
                    ) : (
                      <span className="tnum font-mono tracking-wide">{p.bank.current.account}</span>
                    )}
                  </Fact>
                  <Fact label="IFSC"><span className="font-mono">{p.bank.current.ifsc}</span></Fact>
                  <Fact label="Bank">{[p.bank.current.bankName, p.bank.current.branchName].filter(Boolean).join(", ")}</Fact>
                  <Fact label="Account type">{LABELS.accountType[p.bank.current.accountType]}</Fact>
                  <Fact label="Paid by">{LABELS.paymentMode[p.bank.current.paymentMode]}</Fact>
                  <Fact label="Used from">{formatDate(p.bank.current.effectiveFrom)}</Fact>
                </Facts>
              ) : (
                <p className="text-sm text-fg-muted">No bank account added yet. Salary can&apos;t be paid by bank transfer until one is added.</p>
              )}
              {selfMode && <AskHr>To change your salary account, ask HR to update it for now. They&apos;ll need a cancelled cheque or passbook page.</AskHr>}
            </Section>
            {p.bank.previous.length > 0 && (
              <Section title="Previous accounts">
                <ul className="divide-y divide-border text-sm">
                  {p.bank.previous.map((b) => (
                    <li key={b.id} className="flex min-h-12 flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                      <span className="tnum font-mono">{b.account}</span>
                      <span className="text-fg-muted">
                        {[b.bankName, b.ifsc].filter(Boolean).join(" · ")} · from {formatDate(b.effectiveFrom)}
                      </span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </TabsContent>
        )}

        {p.jobHistory && (
          <TabsContent value="jobs">
            <Section title="Job history" description="Every change is effective-dated. Newest first.">
              {p.jobHistory.length === 0 ? (
                <p className="text-sm text-fg-muted">No job history recorded yet.</p>
              ) : (
                <ol className="relative ml-2 border-l border-border">
                  {p.jobHistory.map((j, i) => (
                    <li key={j.id} className="relative pb-6 pl-6 last:pb-0">
                      <span
                        aria-hidden
                        className={`absolute top-1 -left-[7px] size-3.5 rounded-full border-2 border-surface ${i === 0 && !j.effectiveTo ? "bg-primary" : "bg-muted"}`}
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{LABELS.changeType[j.changeType] ?? j.changeType}</span>
                        {i === 0 && !j.effectiveTo && <StatusPill tone="primary">Current</StatusPill>}
                      </div>
                      <div className="tnum text-xs text-fg-muted">
                        {formatDate(j.effectiveFrom)}
                        {j.effectiveTo ? ` to ${formatDate(j.effectiveTo)}` : " onwards"}
                      </div>
                      <p className="mt-1 text-sm">
                        {[j.designation, j.department, j.branch].filter(Boolean).join(" · ")}
                      </p>
                      <p className="text-xs text-fg-muted">
                        {[j.employmentType, j.grade && `Grade ${j.grade}`, LABELS.workMode[j.workMode], j.manager && `Reports to ${j.manager}`, j.legalEntity].filter(Boolean).join(" · ")}
                      </p>
                      {j.reason && <p className="mt-1 text-xs text-fg-muted italic">“{j.reason}”</p>}
                    </li>
                  ))}
                </ol>
              )}
            </Section>
          </TabsContent>
        )}

        {p.reportingHistory && (
          <TabsContent value="reporting">
            <Section title="Reporting history" description="Changes to reporting and dotted-line managers.">
              {p.reportingHistory.length === 0 ? (
                <p className="text-sm text-fg-muted">No manager changes recorded.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {p.reportingHistory.map((l) => (
                    <li key={l.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-medium">{l.lineType === "DOTTED" ? "Dotted-line manager" : "Reporting manager"}</span>
                        <StatusPill tone={l.status === "APPLIED" ? "success" : l.status === "SCHEDULED" ? "info" : "neutral"}>{LABELS.lineStatus[l.status]}</StatusPill>
                        <span className="tnum text-xs text-fg-muted">from {formatDate(l.effectiveFrom)}</span>
                      </div>
                      <p className="mt-1 text-sm">
                        <span className="text-fg-muted">{l.oldManager ?? "No one"}</span> → <span>{l.newManager ?? "No one"}</span>
                      </p>
                      {l.reason && <p className="text-xs text-fg-muted italic">“{l.reason}”</p>}
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
