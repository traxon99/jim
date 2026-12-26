import { describe, expect, it } from "vitest";
import { isInstallGateExempt } from "../install-gate-exempt";

const ID = "0b5f3c1e-2a4d-4c6b-9e8f-1a2b3c4d5e6f";

describe("isInstallGateExempt", () => {
  it("lets a browser tab read a share link (#638)", () => {
    expect(isInstallGateExempt(`/share/${ID}`, "")).toBe(true);
    expect(isInstallGateExempt(`/share/${ID}`, "from=settings")).toBe(true);
  });

  it("lets Safari show the sign-up confirmation page (#670)", () => {
    expect(isInstallGateExempt("/auth/confirmed", "next=%2F")).toBe(true);
  });

  it("lets any browser read the landing page and privacy policy", () => {
    expect(isInstallGateExempt("/privacy", "")).toBe(true);
    expect(isInstallGateExempt("/welcome", "")).toBe(true);
    expect(isInstallGateExempt("/privacy-other", "")).toBe(false);
  });

  it("lets a desktop browser reach the admin console and its sign-in (#806)", () => {
    expect(isInstallGateExempt("/admin", "")).toBe(true);
    expect(isInstallGateExempt("/admin/audit", "")).toBe(true);
    expect(isInstallGateExempt("/login", "next=/admin")).toBe(true);
    expect(isInstallGateExempt("/admin-tools", "")).toBe(false);
    expect(isInstallGateExempt("/login", "next=/administrator")).toBe(false);
  });

  it("still gates the rest of the app", () => {
    expect(isInstallGateExempt("/routines", "")).toBe(false);
    expect(isInstallGateExempt("/share/not-a-link", "")).toBe(false);
    expect(isInstallGateExempt(`/share/${ID}/other`, "")).toBe(false);
    expect(isInstallGateExempt("/login", `next=/share/${ID}`)).toBe(false);
  });
});
