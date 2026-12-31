import { Cover, Go, useTitle } from "./ui.tsx";

export function HowItWorks() {
  useTitle("How it works");
  return (
    <div className="wrap how">
      <div className="two">
        <div>
          <h1 className="page-title">How it works</h1>
          <p className="say">Plain words first. The cryptography follows for those who want it.</p>
        </div>
        <ol className="plain">
          <li><div><b>Agree</b><span>The employer offers a hidden salary. Only the worker and the employer can open it. The worker checks it and signs the same commitment.</span></div></li>
          <li><div><b>Open</b><span>The contract lists every worker with an accepted salary. The employer cannot leave anyone out.</span></div></li>
          <li><div><b>Lock the money</b><span>The employer locks the total. The contract checks that the salaries add up to it, without seeing any salary. Workers are protected from the next step on: a contract can't tell whether a hidden salary is positive, so a dishonest employer with a fake worker could lock too little.</span></div></li>
          <li><div><b>Set payday</b><span>The employer's browser prepares every payment now and the employer signs them once. Anyone can upload and check them against the chain. When all pass, every payment is covered by the locked money and the plan is armed: nobody can change it, the employer included.</span></div></li>
          <li><div><b>Pay</b><span>On payday anyone can submit the payments, in order. The contract makes each confidential payment itself, and only if it equals the signed salary. Someone must press it and pay a small fee: it does not run by itself.</span></div></li>
          <li><div><b>Check</b><span>Anyone can run seven checks from the blockchain, with no account and no server. <Go to="/">Check the demo payroll</Go>.</span></div></li>
        </ol>
      </div>

      <section className="two" aria-labelledby="public">
        <h2 id="public">What is public</h2>
        <div className="prose">
          <p>Who works for which company, when they are paid, the number of workers, and the payroll total of each run. Any amount a worker withdraws to their own account is public too.</p>
          <p>In a small team, the public total can reveal salaries. When one person joins or leaves, the change in the total is that person's salary, whatever the team size.</p>
          <p className="row" style={{ gap: 14 }}><Cover label="Example of a hidden amount" /> Every salary and payment amount stays covered.</p>
        </div>
      </section>

      <section className="two" aria-labelledby="who">
        <h2 id="who">Who can read amounts</h2>
        <div className="prose">
          <p>The worker reads their own salary and payments. The employer reads the salaries it offered. The company's auditor reads every payment the vault makes, with a key that cannot move money. Each worker registers their own auditor key, so the company's auditor cannot read what a worker later sends privately; the worker's own key can.</p>
        </div>
      </section>

      <section aria-labelledby="crypto">
        <h2 id="crypto">The cryptography</h2>
        <details open>
          <summary>Commitments and the match check</summary>
          <p>A salary <i>v</i> is a Pedersen commitment on the Grumpkin curve, with a secret blinding value <code>r_a</code>. The token's confidential transfer commits to the amount paid with its own blinding value <code>r_t</code>:</p>
          <pre>{"C_agreed   = v ·G + r_a·H\nC_transfer = v'·G + r_t·H"}</pre>
          <p>The employer publishes <code>delta = (r_t − r_a) mod q</code>, and the contract accepts the payment only if:</p>
          <pre>C_transfer == C_agreed + delta·H</pre>
          <p>That holds only when <code>v' = v</code>, unless someone can break discrete logarithms on Grumpkin, which the token already relies on. <code>r_a</code> is secret and different for every amount, so <code>delta</code> reveals nothing about the salary.</p>
        </details>
        <details>
          <summary>Locking the money</summary>
          <p>The contract adds the listed commitments. To fund the run, the employer reveals the total <i>V</i> and <code>R = Σ r_a mod q</code>, and the contract checks <code>Σ C_agreed = V·G + R·H</code> before it takes exactly <i>V</i>. This does not show that each salary is positive; the proofs checked when payday is set do.</p>
        </details>
        <details>
          <summary>Sealed salaries</summary>
          <p>The employer encrypts <code>(v, r_a)</code> to the worker's viewing key with the same key exchange the token uses. The worker's browser opens it and refuses to accept unless <code>v·G + r_a·H</code> equals the commitment on chain.</p>
        </details>
      </section>

    </div>
  );
}
