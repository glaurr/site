import { formatTime } from "@/lib/dates";
import type { Dictionary } from "@/lib/dictionaries";
import type { Locale } from "@/lib/locales";
import type { SiteReport } from "@/lib/site-check/check";
import type { CheckId, Finding, Grade } from "@/lib/site-check/grade";
import { formatDays } from "./time";

type Labels = Dictionary["microapps"]["apps"]["siteChecker"];
type CheckText = {
  title: string;
  warn?: string;
  fail: string;
  certificate?: string;
};

const HEADERS: Partial<Record<CheckId, string>> = {
  hsts: "Strict-Transport-Security: max-age=31536000",
  csp: "Content-Security-Policy-Report-Only: default-src 'self'",
  nosniff: "X-Content-Type-Options: nosniff",
  framing: "X-Frame-Options: SAMEORIGIN",
  referrer: "Referrer-Policy: strict-origin-when-cross-origin",
};

const TONES: Record<Grade, string> = {
  A: "text-gain",
  B: "text-gain",
  C: "text-ink",
  D: "text-accent",
  F: "text-accent",
};

/*
  The result: grade first, then what to change, worst first, then what is
  already right. The colours only repeat what the letter and the words say.

  Host names come from strangers' sites, but React prints them as plain text.
*/
export function Report({
  report,
  lang,
  labels,
}: {
  report: SiteReport;
  lang: Locale;
  labels: Labels;
}) {
  const failed = report.findings.filter(({ result }) => result === "fail");
  const warned = report.findings.filter(({ result }) => result === "warn");
  const passed = report.findings.filter(({ result }) => result === "pass");
  const notes = toNotes(report, labels);

  return (
    <section className="mt-12">
      <div className="flex items-center gap-6 border-t border-rule pt-8">
        <p
          aria-hidden="true"
          className={`text-[5.5rem] leading-none ${TONES[report.grade]}`}
        >
          {report.grade}
        </p>
        <div className="min-w-0">
          <h2 className="text-2xl wrap-anywhere">
            {labels.gradeFor.replace("{host}", report.host)}
            <span className="sr-only">: {report.grade}</span>
          </h2>
          <p className="label mt-2">
            {labels.checkedAt} {formatTime(report.checkedAt, lang)}
          </p>
        </div>
      </div>

      {notes.map((note) => (
        <p key={note} className="mt-6 max-w-[60ch] text-ink-soft wrap-anywhere">
          {note}
        </p>
      ))}

      {failed.length + warned.length > 0 && (
        <ul className="mt-10">
          {[...failed, ...warned].map((finding) => (
            <Problem
              key={finding.id}
              finding={finding}
              report={report}
              lang={lang}
              labels={labels}
            />
          ))}
        </ul>
      )}

      {passed.length > 0 && (
        <div className="border-t border-rule pt-6">
          <h3 className="label">{labels.passed}</h3>
          <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
            {passed.map(({ id }) => (
              <li key={id}>
                <span aria-hidden="true" className="mr-2 text-gain">
                  ✓
                </span>
                {labels.checks[id].title}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Problem({
  finding: { id, result },
  report,
  lang,
  labels,
}: {
  finding: Finding;
  report: SiteReport;
  lang: Locale;
  labels: Labels;
}) {
  const failed = result === "fail";
  const check: CheckText = labels.checks[id];
  const text = !failed
    ? (check.warn ?? check.fail)
    : report.https === "certificate"
      ? (check.certificate ?? check.fail)
      : check.fail;
  const header = id === "csp" && !failed ? undefined : HEADERS[id];

  return (
    <li className="grid gap-x-6 gap-y-2 border-t border-rule py-6 sm:grid-cols-[8.5rem_1fr]">
      <p className={`label sm:pt-1.5 ${failed ? "text-accent" : ""}`}>
        {failed ? labels.results.fail : labels.results.warn}
      </p>
      <div className="min-w-0">
        <h3 className="text-xl">{check.title}</h3>
        <p className="mt-1 max-w-[56ch] text-ink-soft">
          {text.replace("{when}", formatDays(report.certificateDays ?? 0, lang))}
        </p>
        {header && (
          <p className="mt-3 text-sm">
            <span className="label block">{labels.header}</span>
            <code className="mt-1 block bg-paper-sunk px-3 py-2 font-mono text-xs wrap-anywhere">
              {header}
            </code>
          </p>
        )}
      </div>
    </li>
  );
}

function toNotes(report: SiteReport, labels: Labels): string[] {
  if (report.status === null) return [labels.noPage];

  const notes: string[] = [];
  if (report.finalHost !== report.host) {
    notes.push(labels.movedTo.replace("{host}", report.finalHost));
  }
  if (report.status >= 400) {
    notes.push(labels.errorPage.replace("{status}", String(report.status)));
  }
  return notes;
}
