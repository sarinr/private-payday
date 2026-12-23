export function HowItWorks() {
  return (
    <section className="how">
      <h1>How it works</h1>
      <p className="lead">Plain words first. The cryptography follows for those who want it.</p>
      <h2>In plain words</h2>
      <ul>
        <li><b>Hidden salary.</b> The employer and the worker both sign a sealed salary. Only they can open it. Payments can also be read by the company's auditor, and the demo's default worker auditor can read payments that workers receive.</li>
        <li><b>Fully funded.</b> Before payday the employer locks exactly the sum of the hidden salaries in a contract. The contract checks the sum without seeing any salary.</li>
        <li><b>Match check.</b> Each payment is a confidential transfer. The contract releases money only if the hidden amount equals the signed hidden salary, and the transfer happens in the same step.</li>
        <li><b>Complete.</b> The run counts as paid only when every worker on the roster is paid. The contract builds the roster itself from every worker with an accepted agreement, and no one can set "paid" by hand. The contract cannot force an employer to open, fund or finish a run: this page then shows the run as incomplete, or finds no run.</li>
        <li><b>Anyone can check.</b> This page reads the blockchain directly and runs seven checks. It needs no account and no server.</li>
      </ul>
      <h2>What stays public</h2>
      <p>Who works for which company, when they are paid, the payroll total of each run, and the number of workers. In a small team, the public total can reveal salaries.</p>
      <h2>The cryptography</h2>
      <details open>
        <summary>Commitments and the match check</summary>
        <p>A salary <i>v</i> is a Pedersen commitment on the Grumpkin curve: <code>C_agreed = v·G + r_a·H</code>, with a random blinding value <code>r_a</code>. The token's confidential transfer contains <code>C_transfer = v'·G + r_t·H</code>. The employer publishes <code>delta = (r_t − r_a) mod q</code>, and the contract accepts the payment only if <code>C_transfer = C_agreed + delta·H</code>. That holds only when <code>v' = v</code>, unless someone can break discrete logarithms on Grumpkin, which the token already relies on.</p>
      </details>
      <details>
        <summary>Funding</summary>
        <p>The contract adds the roster's commitments. To fund, the employer reveals the total <i>V</i> and <code>R = Σ r_a mod q</code>, and the contract checks <code>Σ C_agreed = V·G + R·H</code> before pulling exactly <i>V</i>.</p>
      </details>
      <details>
        <summary>Sealed terms</summary>
        <p>The employer encrypts <code>(v, r_a)</code> to the worker's viewing key with the same key exchange the token uses. The worker's app opens them and refuses to accept unless <code>v·G + r_a·H</code> equals the commitment on chain.</p>
      </details>
      <details>
        <summary>Limits</summary>
        <p>The on-chain proofs are not zero-knowledge. The amounts are not published, but the proofs come with no formal guarantee that they leak nothing about them: the token is OpenZeppelin's confidential token, whose verifier accepts only non-zero-knowledge proofs, and OpenZeppelin says it has not established whether such proofs leak private values. The code is unaudited and runs on testnet only.</p>
      </details>
    </section>
  );
}
