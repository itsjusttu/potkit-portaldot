// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// test-only: a contract that acts as a PotKit user. It can refuse plain POT, and it can call back into another
/// contract from inside its receive function (re-entrancy).
contract TestReceiver {
    /// when set, plain POT transfers to this contract revert (a holder or seller that cannot receive payouts)
    bool public refuse;
    address public hookTarget;
    bytes public hookData;
    bool public hookRan;
    bool public hookOk;

    function setRefuse(bool r) external {
        refuse = r;
    }

    /// on the next POT received, call `target` with `data` once (the result is recorded, a failure does not revert)
    function setHook(address target, bytes calldata data) external {
        hookTarget = target;
        hookData = data;
        hookRan = false;
        hookOk = false;
    }

    function exec(address target, bytes calldata data) external payable returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call{value: msg.value}(data);
        if (!ok) assembly { revert(add(ret, 32), mload(ret)) }
        return ret;
    }

    receive() external payable {
        require(!refuse, "refused");
        address t = hookTarget;
        if (t != address(0)) {
            hookTarget = address(0);
            hookRan = true;
            (hookOk,) = t.call(hookData);
        }
    }
}
