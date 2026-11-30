import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../defaults";
import {
  autoEndWorkoutMinutes,
  injuriesAffectPrp,
  needsSetup,
  showsInjuryHints,
  showsInjuryRules,
  showsPaceTracker,
  showsPartnerMode,
  showsRestStats,
  showsRpe,
  showsSetTimer,
  showsSetTypes,
  showsStrengthHints,
  showsTempo,
  showsTempoCues,
} from "../features";

describe("showsRpe", () => {
  it("shows RPE in Advanced mode", () => {
    expect(showsRpe({ advancedFeatures: true, dprEnabled: false, showRpe: true })).toBe(true);
  });

  it("hides RPE in Simple mode", () => {
    expect(showsRpe({ advancedFeatures: false, dprEnabled: false, showRpe: true })).toBe(false);
  });

  it("keeps RPE in Simple mode while PRP is on, since PRP reads it", () => {
    expect(showsRpe({ advancedFeatures: false, dprEnabled: true, showRpe: true })).toBe(true);
  });

  it("follows its own switch in Advanced mode", () => {
    expect(showsRpe({ advancedFeatures: true, dprEnabled: false, showRpe: false })).toBe(false);
  });

  it("keeps RPE with its switch off while PRP is on", () => {
    expect(showsRpe({ advancedFeatures: true, dprEnabled: true, showRpe: false })).toBe(true);
  });

  it("treats a row cached before the settings existed as Advanced", () => {
    const { advancedFeatures: _, showRpe: __, ...old } = DEFAULT_SETTINGS;
    expect(showsRpe(old as typeof DEFAULT_SETTINGS)).toBe(true);
  });
});

describe("showsPaceTracker", () => {
  it("follows its own switch in Advanced mode", () => {
    expect(showsPaceTracker({ advancedFeatures: true, showPaceTracker: true })).toBe(true);
    expect(showsPaceTracker({ advancedFeatures: true, showPaceTracker: false })).toBe(false);
  });

  it("is hidden in Simple mode", () => {
    expect(showsPaceTracker({ advancedFeatures: false, showPaceTracker: true })).toBe(false);
  });
});

describe.each([
  ["showsStrengthHints", showsStrengthHints, "showStrengthHints"],
  ["showsSetTypes", showsSetTypes, "showSetTypes"],
  ["showsRestStats", showsRestStats, "showRestStats"],
  ["showsInjuryRules", showsInjuryRules, "showInjuryRules"],
] as const)("%s", (_name, shows, key) => {
  it("follows its own switch in Advanced mode", () => {
    expect(shows({ ...DEFAULT_SETTINGS, advancedFeatures: true, [key]: true })).toBe(true);
    expect(shows({ ...DEFAULT_SETTINGS, advancedFeatures: true, [key]: false })).toBe(false);
  });

  it("is hidden in Simple mode", () => {
    expect(shows({ ...DEFAULT_SETTINGS, advancedFeatures: false, [key]: true })).toBe(false);
  });

  it("treats a row cached before the setting existed as on", () => {
    const { [key]: _, ...old } = DEFAULT_SETTINGS;
    expect(shows(old as typeof DEFAULT_SETTINGS)).toBe(true);
  });
});

describe.each([
  ["injuriesAffectPrp", injuriesAffectPrp, "injuriesAffectPrp"],
  ["showsInjuryHints", showsInjuryHints, "showInjuryHints"],
] as const)("%s", (_name, check, key) => {
  it("follows its own switch", () => {
    expect(check({ ...DEFAULT_SETTINGS, [key]: true })).toBe(true);
    expect(check({ ...DEFAULT_SETTINGS, [key]: false })).toBe(false);
  });

  it("holds in Simple mode, since injuries are a core feature", () => {
    const simple: typeof DEFAULT_SETTINGS = { ...DEFAULT_SETTINGS, advancedFeatures: false };
    expect(check(simple)).toBe(true);
  });

  it("treats a row cached before the setting existed as on", () => {
    const { [key]: _, ...old } = DEFAULT_SETTINGS;
    expect(check(old as typeof DEFAULT_SETTINGS)).toBe(true);
  });
});

describe("showsSetTimer", () => {
  it("is off by default", () => {
    expect(showsSetTimer(DEFAULT_SETTINGS)).toBe(false);
  });

  it("follows its own switch in Advanced mode", () => {
    expect(showsSetTimer({ advancedFeatures: true, showSetTimer: true })).toBe(true);
    expect(showsSetTimer({ advancedFeatures: true, showSetTimer: false })).toBe(false);
  });

  it("is hidden in Simple mode", () => {
    expect(showsSetTimer({ advancedFeatures: false, showSetTimer: true })).toBe(false);
  });

  it("treats a row cached before the setting existed as off", () => {
    const { showSetTimer: _, ...old } = DEFAULT_SETTINGS;
    expect(showsSetTimer(old as typeof DEFAULT_SETTINGS)).toBe(false);
  });
});

describe("autoEndWorkoutMinutes", () => {
  it("is the stored value, with null meaning Off", () => {
    expect(autoEndWorkoutMinutes({ autoEndWorkoutMinutes: 90 })).toBe(90);
    expect(autoEndWorkoutMinutes({ autoEndWorkoutMinutes: null })).toBeNull();
  });

  it("gives a row cached before the setting existed the 1 hr default", () => {
    const { autoEndWorkoutMinutes: _, ...old } = DEFAULT_SETTINGS;
    expect(autoEndWorkoutMinutes(old as typeof DEFAULT_SETTINGS)).toBe(60);
  });
});

describe("needsSetup", () => {
  it("opens setup for a server row that hasn't onboarded", () => {
    expect(needsSetup({ onboardedAt: null })).toBe(true);
  });

  it("doesn't once setup is finished or skipped", () => {
    expect(needsSetup({ onboardedAt: new Date() })).toBe(false);
  });

  it("waits while settings haven't loaded yet", () => {
    expect(needsSetup(undefined)).toBe(false);
  });

  it("ignores a row cached before the field existed", () => {
    expect(needsSetup({} as { onboardedAt: Date | null })).toBe(false);
  });
});

describe("showsTempo", () => {
  it("is off by default", () => {
    expect(showsTempo(DEFAULT_SETTINGS)).toBe(false);
  });

  it("follows its own switch in Advanced mode", () => {
    expect(showsTempo({ advancedFeatures: true, showTempo: true })).toBe(true);
    expect(showsTempo({ advancedFeatures: true, showTempo: false })).toBe(false);
  });

  it("is hidden in Simple mode", () => {
    expect(showsTempo({ advancedFeatures: false, showTempo: true })).toBe(false);
  });

  it("treats a row cached before the setting existed as off", () => {
    const { showTempo: _, ...old } = DEFAULT_SETTINGS;
    expect(showsTempo(old as typeof DEFAULT_SETTINGS)).toBe(false);
  });
});

describe("showsTempoCues", () => {
  const allOn = { advancedFeatures: true, showSetTimer: true, showTempo: true, tempoCues: true };

  it("is off by default", () => {
    expect(showsTempoCues(DEFAULT_SETTINGS)).toBe(false);
  });

  it("is on only with the set timer, tempo and cues all on", () => {
    expect(showsTempoCues(allOn)).toBe(true);
  });

  it("needs the set timer, which enables it", () => {
    expect(showsTempoCues({ ...allOn, showSetTimer: false })).toBe(false);
  });

  it("needs tempo and its own switch", () => {
    expect(showsTempoCues({ ...allOn, showTempo: false })).toBe(false);
    expect(showsTempoCues({ ...allOn, tempoCues: false })).toBe(false);
  });

  it("is hidden in Simple mode", () => {
    expect(showsTempoCues({ ...allOn, advancedFeatures: false })).toBe(false);
  });
});

describe("showsPartnerMode", () => {
  it("is off until turned on, and only in Advanced mode", () => {
    expect(showsPartnerMode({ advancedFeatures: true, showPartnerMode: true })).toBe(true);
    expect(showsPartnerMode({ advancedFeatures: true, showPartnerMode: false })).toBe(false);
    expect(showsPartnerMode({ advancedFeatures: false, showPartnerMode: true })).toBe(false);
    const { showPartnerMode: _, ...old } = DEFAULT_SETTINGS;
    expect(showsPartnerMode(old as typeof DEFAULT_SETTINGS)).toBe(false);
  });
});
