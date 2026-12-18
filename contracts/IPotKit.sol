// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice ABI of PotKit.yul (option D): invoice records, an internal share ledger, the native-POT settlement pool and a
/// fixed-price market. There are no view functions (read storage with eth_getStorageAt, layout at the top of PotKit.yul)
/// and no revert reasons. Shares are whole numbers; face value and prices are wei.
interface IPotKit {
    /// One topic for every action. Kinds and their words:
    /// 1 issue · 2 redeem · 4 settle(a = amount) · 5 claim(a = shares, b = payout) · 6 list(a = price, b = shares)
    /// · 7 buy(a = shares, b = cost, c = seller) · 8 cancel(a = shares returned)
    /// Kind 1 carries more data than these four words: abi.encode(1) followed by the arguments of issue()
    /// (units, face, due, invoice kind, note).
    event Activity(uint256 indexed id, address indexed actor, uint256 kind, uint256 a, uint256 b, uint256 c);

    /// create + lock: `units` whole shares (1 .. 10^12) all go to the caller, who becomes the issuer; faceValue in wei
    /// (1 .. 2^96-1); dueDate unix seconds (0 = none). invoiceKind 0 invoice · 1 content right · 2 equipment and the
    /// note are only logged, not stored or checked.
    function issue(uint256 units, uint256 faceValue, uint256 dueDate, uint256 invoiceKind, string calldata note) external returns (uint256 id);
    /// escrow `amount` of your shares at `price` wei per share; one open listing per seller and invoice; not after settlement
    function list(uint256 id, uint256 price, uint256 amount) external;
    /// msg.value must equal price * amount; not after settlement
    function buy(uint256 id, address seller, uint256 amount) external payable;
    /// close your own listing (also when sold out, or after settlement) and take back the unsold shares
    function cancel(uint256 id) external;
    /// anyone pays exactly the face value (msg.value)
    function settle(uint256 id) external payable;
    /// burn all of your shares and receive their pro-rata part of the settlement
    function claim(uint256 id) external;
    /// issuer only: clear the invoice. Before settlement while holding every share; after it once all shares are claimed
    function redeem(uint256 id) external;
}
