import { describe, expect, it } from "vitest";
import { addDays, canSubmitWithLicense, licenseReminderDue, licenseStatus, needsRenewalConfirmation, todayIn } from "./license";

describe("licenseStatus", () => {
  const exp = "2026-12-20";
  it("moves through valid → expiring → grace → expired", () => {
    expect(licenseStatus(exp, 15, "2026-12-12").state).toBe("valid");
    expect(licenseStatus(exp, 15, "2026-12-13").state).toBe("expiring"); // 7 days before
    expect(licenseStatus(exp, 15, "2026-12-20").state).toBe("expiring"); // the expiry day is still valid
    expect(licenseStatus(exp, 15, "2026-12-21").state).toBe("grace");
    expect(licenseStatus(exp, 15, "2027-01-04")).toEqual({ state: "grace", expiresOn: exp, graceUntil: "2027-01-04" });
    expect(licenseStatus(exp, 15, "2027-01-05").state).toBe("expired");
    expect(licenseStatus(null, 15, "2027-01-05")).toEqual({ state: "unknown", expiresOn: null, graceUntil: null });
  });

  it("uses the country's grace period, and drives the submit and confirmation rules", () => {
    expect(licenseStatus(exp, 0, "2026-12-21").state).toBe("expired");
    expect(licenseStatus(exp, 30, "2027-01-19").state).toBe("grace");
    for (const [today, submit, confirm] of [
      ["2026-12-01", true, false],
      ["2026-12-15", true, false],
      ["2026-12-25", true, true],
      ["2027-01-10", false, true],
    ] as const) {
      const s = licenseStatus(exp, 15, today);
      expect(canSubmitWithLicense(s), today).toBe(submit);
      expect(needsRenewalConfirmation(s), today).toBe(confirm);
    }
  });
});

describe("licenseReminderDue", () => {
  const status = (today: string) => licenseStatus("2026-12-20", 15, today);
  it("every 2 days from 7 days before expiry until the grace period ends", () => {
    let last: string | null = null;
    const sent: string[] = [];
    for (let day = "2026-12-01"; day <= "2027-01-20"; day = addDays(day, 1)) {
      if (licenseReminderDue(status(day), last, day)) {
        sent.push(day);
        last = day;
      }
    }
    expect(sent[0]).toBe("2026-12-13");
    expect(sent.at(-1)).toBe("2027-01-04");
    for (let i = 1; i < sent.length; i++) expect(addDays(sent[i - 1]!, 2)).toBe(sent[i]);
  });
  it("never twice on one day, and nothing without an expiry date", () => {
    expect(licenseReminderDue(status("2026-12-14"), "2026-12-14", "2026-12-14")).toBe(false);
    expect(licenseReminderDue(status("2026-12-14"), "2026-12-13", "2026-12-14")).toBe(false);
    expect(licenseReminderDue(licenseStatus(null, 15, "2026-12-14"), null, "2026-12-14")).toBe(false);
  });
});

describe("dates", () => {
  it("adds days across months and years; today is a Jordan date", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    // 22:30 UTC is already the next day in Amman (UTC+3).
    expect(todayIn("Asia/Amman", new Date("2026-11-29T22:30:00Z"))).toBe("2026-11-30");
  });
});
