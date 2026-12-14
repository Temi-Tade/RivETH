import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.create();

describe("ERC20 supply access control", function () {
  async function deployToken() {
    const [owner, minter, holder, outsider] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("ERC20");
    const token = await Token.deploy("Example Token", "EXT");

    return { token, owner, minter, holder, outsider };
  }

  it("allows the deployer to mint and rejects an unrelated caller", async function () {
    const { token, owner, holder, outsider } = await deployToken();

    await expect(token.connect(owner).mintTokens(holder.address, 100))
      .to.emit(token, "Transfer")
      .withArgs(ethers.ZeroAddress, holder.address, 100);
    await expect(token.connect(outsider).mintTokens(holder.address, 1))
      .to.be.revertedWithCustomError(token, "ERC20__NotMinter");

    expect(await token.totalSupply()).to.equal(100);
    expect(await token.balanceOf(holder.address)).to.equal(100);
  });

  it("lets only the owner authorize additional minters", async function () {
    const { token, owner, minter, holder, outsider } = await deployToken();

    await expect(token.connect(outsider).whiteListMinter(minter.address))
      .to.be.revertedWithCustomError(token, "ERC20__NotOwner");
    await token.connect(owner).whiteListMinter(minter.address);
    await token.connect(minter).mintTokens(holder.address, 25);

    expect(await token.isMinter(minter.address)).to.equal(true);
    expect(await token.balanceOf(holder.address)).to.equal(25);
  });

  it("allows holders to burn their own tokens but not another holder's tokens", async function () {
    const { token, owner, holder, outsider } = await deployToken();
    await token.connect(owner).mintTokens(holder.address, 50);

    await expect(token.connect(outsider).burnTokens(holder.address, 10))
      .to.be.revertedWithCustomError(token, "ERC20__NotTokenOwner");
    await token.connect(holder).burnTokens(holder.address, 10);

    expect(await token.balanceOf(holder.address)).to.equal(40);
    expect(await token.totalSupply()).to.equal(40);
  });

  it("allows AppStore and TokenShop to be authorized after deployment", async function () {
    const { token, owner } = await deployToken();
    const AppStore = await ethers.getContractFactory("AppStore");
    const TokenShop = await ethers.getContractFactory("TokenShop");
    const appStore = await AppStore.deploy(token.target);
    const tokenShop = await TokenShop.deploy(token.target);

    await token.connect(owner).whiteListMinter(appStore.target);
    await token.connect(owner).whiteListMinter(tokenShop.target);

    expect(await token.isMinter(appStore.target)).to.equal(true);
    expect(await token.isMinter(tokenShop.target)).to.equal(true);
  });

  it("requires TokenShop to be explicitly authorized before it can mint", async function () {
    const { token, owner, outsider } = await deployToken();
    const TokenShop = await ethers.getContractFactory("TokenShop");
    const tokenShop = await TokenShop.deploy(token.target);

    await expect(outsider.sendTransaction({
      to: tokenShop.target,
      value: ethers.parseEther("0.001"),
    })).to.be.revertedWithCustomError(token, "ERC20__NotMinter");

    await token.connect(owner).whiteListMinter(tokenShop.target);
    await outsider.sendTransaction({
      to: tokenShop.target,
      value: ethers.parseEther("0.001"),
    });

    expect(await token.balanceOf(outsider.address)).to.be.greaterThan(0);
  });

  it("prevents wrapped Ether and vault shares from using base supply operations", async function () {
    const { token, owner, holder } = await deployToken();
    const WrappedETH = await ethers.getContractFactory("WrappedETH");
    const wrappedEther = await WrappedETH.deploy();
    const Vault = await ethers.getContractFactory("ERC4626");
    const vault = await Vault.deploy(token.target);

    await expect(wrappedEther.mintTokens(holder.address, 1))
      .to.be.revertedWithCustomError(wrappedEther, "WrappedETH__UnsupportedTokenOperation");
    await expect(wrappedEther.burnTokens(owner.address, 1))
      .to.be.revertedWithCustomError(wrappedEther, "WrappedETH__UnsupportedTokenOperation");
    await expect(vault.mintTokens(holder.address, 1))
      .to.be.revertedWithCustomError(vault, "ERC4626__UnsupportedTokenOperation");
    await expect(vault.burnTokens(owner.address, 1))
      .to.be.revertedWithCustomError(vault, "ERC4626__UnsupportedTokenOperation");
  });
});
