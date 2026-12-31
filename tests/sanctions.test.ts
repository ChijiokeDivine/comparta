import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertAddressNotSanctioned,
  resolveSanctionsConfig,
  SanctionsScreeningError,
  screenAddress,
  type SanctionsConfig,
} from "@/lib/sanctions/screen";

const ADDRESS = "0x1111111111111111111111111111111111111111";

function boolResult(value: boolean) {
  return `0x${"0".repeat(63)}${value ? "1" : "0"}`;
}

function config(failClosed = false): SanctionsConfig {
  return {
    contractAddress: "0x40C57923924B5c5c5455c48D93317139ADDaC8fb",
    rpcUrl: "https://rpc.example.test",
    failClosed,
  };
}

function mockOracle(result: string) {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ jsonrpc: "2.0", id: 1, result }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sanctions screening", () => {
  it("resolves the default oracle address and env overrides", () => {
    const defaults = resolveSanctionsConfig({});
    expect(defaults.contractAddress).toBe(
      "0x40C57923924B5c5c5455c48D93317139ADDaC8fb"
    );
    expect(defaults.failClosed).toBe(false);

    const custom = resolveSanctionsConfig({
      SANCTIONS_CONTRACT_ADDRESS: "0x2222222222222222222222222222222222222222",
      SANCTIONS_RPC_URL: "https://custom.example.test",
      SANCTIONS_FAIL_CLOSED: "true",
    });
    expect(custom.contractAddress).toBe(
      "0x2222222222222222222222222222222222222222"
    );
    expect(custom.rpcUrl).toBe("https://custom.example.test");
    expect(custom.failClosed).toBe(true);
  });

  it("returns CLEAR when the oracle says the address is not sanctioned", async () => {
    const fetchMock = mockOracle(boolResult(false));
    const result = await screenAddress(ADDRESS, config());
    expect(result.status).toBe("CLEAR");
    await expect(
      assertAddressNotSanctioned(ADDRESS, config())
    ).resolves.toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://rpc.example.test");
    const body = JSON.parse(String(init.body));
    expect(body.method).toBe("eth_call");
    expect(body.params[0].to).toBe(config().contractAddress);
    expect(body.params[0].data.startsWith("0x")).toBe(true);
  });

  it("throws SANCTIONED on a hit", async () => {
    mockOracle(boolResult(true));
    const result = await screenAddress(ADDRESS, config());
    expect(result.status).toBe("SANCTIONED");

    await expect(
      assertAddressNotSanctioned(ADDRESS, config())
    ).rejects.toMatchObject({
      name: "SanctionsScreeningError",
      code: "SANCTIONED",
    });
  });

  it("fails open when the oracle is unreachable and fail-closed is off", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      })
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await screenAddress(ADDRESS, config(false));
    expect(result.status).toBe("UNAVAILABLE");
    await expect(
      assertAddressNotSanctioned(ADDRESS, config(false))
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("fails closed when SANCTIONS_FAIL_CLOSED is on", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 503,
        json: async () => ({}),
      }))
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      assertAddressNotSanctioned(ADDRESS, config(true))
    ).rejects.toBeInstanceOf(SanctionsScreeningError);
    await expect(
      assertAddressNotSanctioned(ADDRESS, config(true))
    ).rejects.toMatchObject({ code: "SCREENING_UNAVAILABLE" });
    error.mockRestore();
  });

  it("skips non-EVM addresses rather than misreporting an oracle failure", async () => {
    const result = await screenAddress("not-an-evm-address", config(true));
    expect(result.status).toBe("UNSUPPORTED");
    await expect(
      assertAddressNotSanctioned("not-an-evm-address", config(true))
    ).resolves.toBeUndefined();
  });
});
