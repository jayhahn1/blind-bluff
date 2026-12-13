import "@fhevm/hardhat-plugin";
import "@nomicfoundation/hardhat-chai-matchers";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-verify";
import "@typechain/hardhat";
import "hardhat-deploy";
import "hardhat-gas-reporter";
import type { HardhatUserConfig } from "hardhat/config";
import { vars } from "hardhat/config";
import type { HttpNetworkAccountsUserConfig } from "hardhat/types";
import "solidity-coverage";

import "./tasks/accounts";
import "./tasks/FHECounter";

// Run 'npx hardhat vars setup' to see the list of variables that need to be set

const MNEMONIC: string = vars.get("MNEMONIC", "test test test test test test test test test test test junk");
const INFURA_API_KEY: string = vars.get("INFURA_API_KEY", "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz");

// SECURITY: The deployer private key lives ONLY in the coordinator's local
// environment only.
// It is passed at runtime via the PRIVATE_KEY env var and is NEVER committed,
// written to .env, stored in hardhat vars, or logged. Do not add console.log
// calls that reference PRIVATE_KEY or the accounts config.
const RAW_PRIVATE_KEY: string = (process.env.PRIVATE_KEY ?? "").trim();
const PRIVATE_KEY: string | undefined =
  RAW_PRIVATE_KEY.length === 0
    ? undefined
    : RAW_PRIVATE_KEY.startsWith("0x")
      ? RAW_PRIVATE_KEY
      : `0x${RAW_PRIVATE_KEY}`;

if (PRIVATE_KEY !== undefined && !/^0x[0-9a-fA-F]{64}$/.test(PRIVATE_KEY)) {
  // Intentionally does not include the value in the message.
  throw new Error("PRIVATE_KEY env var is set but is not a 32-byte hex string.");
}

// Sepolia accounts: private key if provided (preferred), else the mnemonic flow as before.
const sepoliaAccounts: HttpNetworkAccountsUserConfig =
  PRIVATE_KEY !== undefined
    ? [PRIVATE_KEY]
    : {
        mnemonic: MNEMONIC,
        path: "m/44'/60'/0'/0/",
        count: 10,
      };

const config: HardhatUserConfig = {
  defaultNetwork: "hardhat",
  namedAccounts: {
    deployer: 0,
  },
  etherscan: {
    apiKey: {
      sepolia: vars.get("ETHERSCAN_API_KEY", ""),
    },
  },
  gasReporter: {
    currency: "USD",
    enabled: process.env.REPORT_GAS ? true : false,
    excludeContracts: [],
  },
  networks: {
    hardhat: {
      accounts: {
        mnemonic: MNEMONIC,
      },
      chainId: 31337,
    },
    anvil: {
      accounts: {
        mnemonic: MNEMONIC,
        path: "m/44'/60'/0'/0/",
        count: 10,
      },
      chainId: 31337,
      url: "http://localhost:8545",
    },
    sepolia: {
      accounts: sepoliaAccounts,
      chainId: 11155111,
      // Coordinator patch: fall back to a public Sepolia RPC when no real Infura key is set,
      // so deploys work without an Infura account. Set INFURA_API_KEY via `npx hardhat vars set` to use Infura.
      url:
        INFURA_API_KEY && INFURA_API_KEY !== "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz"
          ? `https://sepolia.infura.io/v3/${INFURA_API_KEY}`
          : "https://ethereum-sepolia-rpc.publicnode.com",
    },
  },
  paths: {
    artifacts: "./artifacts",
    cache: "./cache",
    sources: "./contracts",
    tests: "./test",
  },
  solidity: {
    version: "0.8.27",
    settings: {
      metadata: {
        // Not including the metadata hash
        // https://github.com/paulrberg/hardhat-template/issues/31
        bytecodeHash: "none",
      },
      // Disable the optimizer when debugging
      // https://hardhat.org/hardhat-network/#solidity-optimizer-support
      optimizer: {
        enabled: true,
        runs: 800,
      },
      evmVersion: "cancun",
    },
  },
  typechain: {
    outDir: "types",
    target: "ethers-v6",
  },
};

export default config;
