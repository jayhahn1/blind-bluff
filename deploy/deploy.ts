import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

/**
 * Deploys BlindBluff (no constructor args).
 *
 * Usage:
 *   npx hardhat deploy --network sepolia --tags BlindBluff
 *
 * The deployer is namedAccounts.deployer (index 0). On Sepolia that is the
 * account derived from PRIVATE_KEY if set, else from the MNEMONIC var.
 */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  // Fail fast with a clear message if the deployer has no funds on a live network.
  // Only the public address and balance are printed, never key material.
  if (hre.network.name !== "hardhat") {
    const balance = await hre.ethers.provider.getBalance(deployer);
    console.log(`Network: ${hre.network.name}`);
    console.log(`Deployer: ${deployer}`);
    console.log(`Balance: ${hre.ethers.formatEther(balance)} ETH`);
    if (balance === 0n) {
      throw new Error(
        `Deployer ${deployer} has 0 ETH on ${hre.network.name}. Fund it from a faucet before deploying.`,
      );
    }
  }

  const deployedBlindBluff = await deploy("BlindBluff", {
    from: deployer,
    log: true,
  });

  console.log(`BlindBluff contract: ${deployedBlindBluff.address}`);
};

export default func;
func.id = "deploy_blindBluff"; // prevents re-execution of this script
func.tags = ["BlindBluff"];
