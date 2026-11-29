import { random } from './domain.js';

export function explore(seed, rounds = 600) {
  const rewards = [0.23,0.37,0.51,0.42];
  const simulate = policy => {
    const rng = random(seed);
    const choices = [0,0,0,0], wins = [0,0,0,0];
    const log = [];
    for (let t=0;t<rounds;t++) {
      const rates = choices.map((n,i)=>n ? wins[i]/n : 0);
      const scores = rates.map((rate,i)=>policy==='ucb'
        ? rate + (choices[i] ? Math.sqrt(2*Math.log(t+1)/choices[i]) : Infinity) : rate);
      const greedy = scores.indexOf(Math.max(...scores));
      const epsilon = policy==='epsilon' ? 0.2 : policy==='uniform' ? 1 : 0;
      const arm = rng()<epsilon ? Math.floor(rng()*rewards.length) : greedy;
      const probability = epsilon/rewards.length + (arm===greedy ? 1-epsilon : 0);
      const reward = Number(rng()<rewards[arm]);
      log.push({arm,reward,probability});
      choices[arm]++; wins[arm]+=reward;
    }
    return { reward:wins.reduce((a,b)=>a+b,0)/rounds, choices, log };
  };
  const policies = Object.fromEntries(['greedy','epsilon','ucb','uniform'].map(policy=>[policy,simulate(policy)]));
  const log = policies.epsilon.log;
  // A fixed policy chooses arm 2. This is one-step evaluation using actual conditional logger probabilities.
  const matched = log.filter(row=>row.arm===2);
  const weighted = matched.map(row=>1/row.probability);
  const weightSum = weighted.reduce((a,b)=>a+b,0);
  const ips = matched.reduce((a,row)=>a+row.reward/row.probability,0)/rounds;
  return { rounds, policies, staticPolicy:{ arm:2, trueMean:rewards[2], ips, matches:matched.length,
    ess:weightSum**2 / (weighted.reduce((a,b)=>a+b*b,0) || 1) } };
}

