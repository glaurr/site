import { describe, expect, it } from "vitest";

import { checkSite } from "./check";
import {
  SafeRequestError,
  type Hop,
  type SafeRequestErrorCode,
} from "./safe-request";

type Answer = string[] | SafeRequestErrorCode;

const inDays = (days: number) => new Date(Date.now() + (days + 0.5) * 86_400_000);

function site(answers: { https: Answer; http: Answer }, status = 200) {
  return async (address: string): Promise<Hop[]> => {
    const answer = address.startsWith("https:") ? answers.https : answers.http;
    if (typeof answer === "string") throw new SafeRequestError(answer);

    return answer.map((url, index) => ({
      url,
      status: index === answer.length - 1 ? status : 301,
      headers: {},
      certificateExpires: url.startsWith("https:") ? inDays(30 + index) : null,
    }));
  };
}

const resultOf = (
  report: Awaited<ReturnType<typeof checkSite>>,
  id: string,
) => report.findings.find((finding) => finding.id === id)?.result;

describe("checkSite", () => {
  it("reports where the visitor ends up and the soonest certificate", async () => {
    const report = await checkSite(
      "example.com",
      site({
        https: ["https://example.com/", "https://www.example.com/?token=secret"],
        http: ["http://example.com/", "https://example.com/"],
      }),
    );

    expect(report).toMatchObject({
      host: "example.com",
      finalHost: "www.example.com",
      status: 200,
      certificateDays: 30,
      grade: "D",
    });
    expect(resultOf(report, "redirect")).toBe("pass");
    expect(JSON.stringify(report)).not.toContain("secret");
  });

  it("fails the redirect check when http stays http", async () => {
    const report = await checkSite(
      "example.com",
      site({ https: ["https://example.com/"], http: ["http://example.com/"] }),
    );
    expect(resultOf(report, "redirect")).toBe("fail");
  });

  it("accepts a site that does not answer on http at all", async () => {
    const report = await checkSite(
      "example.com",
      site({ https: ["https://example.com/"], http: "unreachable" }),
    );
    expect(resultOf(report, "redirect")).toBe("pass");
  });

  it("gives an F when https sends the visitor back to http", async () => {
    const report = await checkSite(
      "example.com",
      site({
        https: ["https://example.com/", "http://example.com/"],
        http: ["http://example.com/"],
      }),
    );
    expect(report).toMatchObject({ grade: "F", certificateDays: null });
  });

  it("reports a bad certificate instead of throwing", async () => {
    const report = await checkSite(
      "example.com",
      site({ https: "certificate", http: "certificate" }),
    );

    expect(report).toMatchObject({
      grade: "F",
      status: null,
      https: "certificate",
    });
    expect(resultOf(report, "https")).toBe("fail");
    expect(resultOf(report, "redirect")).toBe("pass");
  });

  it("gives an F to a site without https", async () => {
    const report = await checkSite(
      "example.com",
      site({ https: "unreachable", http: ["http://example.com/"] }),
    );
    expect(report.grade).toBe("F");
  });

  it("throws when nothing answers", async () => {
    await expect(
      checkSite("example.com", site({ https: "timeout", http: "unreachable" })),
    ).rejects.toMatchObject({ code: "timeout" });
  });

  it("throws when either side points somewhere private", async () => {
    await expect(
      checkSite(
        "example.com",
        site({ https: ["https://example.com/"], http: "blocked" }),
      ),
    ).rejects.toMatchObject({ code: "blocked" });
  });
});
