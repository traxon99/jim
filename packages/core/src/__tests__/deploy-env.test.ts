import { describe, expect, it } from "vitest";
import {
  deployAppUrl,
  deployCommitSha,
  deployEnv,
  deployHost,
  deployRegion,
  deployRepo,
  isProductionDeploy,
} from "../deploy-env";

describe("deployEnv", () => {
  it("is null on a local build", () => {
    expect(deployEnv({})).toBeNull();
    expect(isProductionDeploy({})).toBe(false);
  });

  it("reads Vercel's VERCEL_ENV when JIM_DEPLOY_ENV is unset", () => {
    expect(deployEnv({ VERCEL_ENV: "production" })).toBe("production");
    expect(deployEnv({ VERCEL_ENV: "preview" })).toBe("preview");
    expect(isProductionDeploy({ VERCEL_ENV: "preview" })).toBe(false);
  });

  it("lets JIM_DEPLOY_ENV win, so a self-hosted build can be production", () => {
    expect(isProductionDeploy({ JIM_DEPLOY_ENV: "production" })).toBe(true);
    expect(deployEnv({ JIM_DEPLOY_ENV: "preview", VERCEL_ENV: "production" })).toBe("preview");
  });

  it("ignores blank and unknown values", () => {
    expect(deployEnv({ JIM_DEPLOY_ENV: " ", VERCEL_ENV: "production" })).toBe("production");
    expect(deployEnv({ JIM_DEPLOY_ENV: "prod" })).toBeNull();
  });
});

describe("host facts", () => {
  it("prefers Vercel's commit and repo, falling back to JIM_*", () => {
    expect(deployCommitSha({ VERCEL_GIT_COMMIT_SHA: "abc", JIM_GIT_SHA: "def" })).toBe("abc");
    expect(deployCommitSha({ JIM_GIT_SHA: "def" })).toBe("def");
    expect(deployCommitSha({})).toBeNull();
    expect(
      deployRepo({ VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r", JIM_GIT_REPO: "x/y" }),
    ).toBe("o/r");
    expect(deployRepo({ JIM_GIT_REPO: "x/y" })).toBe("x/y");
  });

  it("prefers Vercel, then Fly, then JIM_REGION", () => {
    expect(deployRegion({ VERCEL_REGION: "iad1", JIM_REGION: "home" })).toBe("iad1");
    expect(deployRegion({ FLY_REGION: "iad", JIM_REGION: "home" })).toBe("iad");
    expect(deployRegion({ JIM_REGION: "home" })).toBe("home");
  });

  it("names the host", () => {
    expect(deployHost({ VERCEL: "1" })).toBe("Vercel");
    expect(deployHost({ FLY_APP_NAME: "jim-mcp" })).toBe("Fly");
    expect(deployHost({ JIM_HOST_NAME: "Home server" })).toBe("Home server");
    expect(deployHost({})).toBe("Self-hosted");
  });

  it("builds the app URL from JIM_APP_URL or Vercel's production host", () => {
    expect(deployAppUrl({ JIM_APP_URL: "https://jim.example.com/" })).toBe(
      "https://jim.example.com",
    );
    expect(deployAppUrl({ VERCEL_PROJECT_PRODUCTION_URL: "jim.vercel.app" })).toBe(
      "https://jim.vercel.app",
    );
    expect(deployAppUrl({})).toBeNull();
  });
});
