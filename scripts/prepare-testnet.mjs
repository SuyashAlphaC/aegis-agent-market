// Local operator setup. Only public addresses are written to the funding sheet.
import { Wallet, getAddress } from "ethers";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { PrivateKey } from "@hiero-ledger/sdk";
import { parseEnv } from "node:util";

const file = ".env";
const keys = ["OWNER", "BUYER", "HONEST", "ROGUE", "VERIFIER", "ENS_WRITER"];
if (!existsSync(file)) {
  const config = readFileSync(".env.example", "utf8");
  const values = Object.fromEntries(
    keys.map((role) => [role + "_KEY", Wallet.createRandom().privateKey]),
  );
  values.HCS_OPERATOR_KEY = Wallet.createRandom().privateKey.slice(2);
  values.HCS_KEY_TYPE = "ecdsa";
  values.ENS_PARENT = "aegis-agent-market.eth";
  values.SEPOLIA_TOKEN_OUT = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
  values.SITE_URL = "https://suyashalphac.github.io/aegis-agent-market/";
  writeFileSync(
    file,
    config.replace(/^([A-Z_]+)=.*$/gm, (line, key) =>
      key in values ? key + "=" + values[key] : line,
    ),
    { flag: "wx", mode: 0o600 },
  );
}
const config = parseEnv(readFileSync(file, "utf8"));
const roles = {};
for (const role of keys) {
  const key = config[role + "_KEY"];
  if (key) {
    try {
      roles[role] = new Wallet(key).address;
    } catch {
      throw Error("Invalid " + role + " key in .env.");
    }
  }
}
if (config.HCS_KEY_TYPE === "ecdsa" && config.HCS_OPERATOR_KEY) {
  try {
    roles.HCS_OPERATOR = getAddress(
      "0x" +
        PrivateKey.fromStringECDSA(
          config.HCS_OPERATOR_KEY,
        ).publicKey.toEvmAddress(),
    );
  } catch {
    throw Error("Invalid ECDSA HCS_OPERATOR_KEY in .env.");
  }
} else if (config.HCS_OPERATOR_ID) roles.HCS_OPERATOR = config.HCS_OPERATOR_ID;
mkdirSync(".aegis/testnet", { recursive: true, mode: 0o700 });
writeFileSync(
  ".aegis/testnet/funding.json",
  JSON.stringify(roles, null, 2) + "\n",
  { mode: 0o600 },
);
console.log("Testnet funding addresses (.aegis/testnet/funding.json)");
for (const [role, address] of Object.entries(roles)) console.log(role, address);
