import assert from "node:assert/strict";
import test from "node:test";
import { cell, knowledgeReading } from "@red-cup-engineering/signcell";
import { abduce, always, derivation, fire, prove, rule, ruleDerivationVersions, step } from "@red-cup-engineering/signchain/rules";

const coordinate = name => ({ subject: name, predicate: "rel", object: "target" });
const goal = (cell, atLeast) => ({ cell, atLeast });
const consequence = (cell, reading) => ({ cell, reading });

test("backward proofs agree with forward closure on jointly established evidence", () => {
  const a = coordinate("a"), b = coordinate("b");
  const rules = [
    always(a, "told true"),
    always(a, "denied"),
    rule("requires both", [goal(a, "both")], consequence(b, "true")),
  ];
  const forward = step(rules, step(rules, []));
  assert.deepEqual(Object.fromEntries(forward.map(value => [value.subject, knowledgeReading(value)])),
    { a: "stable", b: "potential" });
  const result = prove(rules, [], goal(b, "held"), { maxDepth: 2 });
  assert.equal(result.source, "derived");
  const joined = result.children[0].clauses[0];
  assert.equal(joined.claim.atLeast, "both");
  assert.equal(joined.evidence.for.children[0].rule, rules[0].name);
  assert.equal(joined.evidence.against.children[0].rule, rules[1].name);
  assert.equal(prove(rules, [], goal(b, "held"), { maxDepth: 1 }).source, "failed");
});

test("backward proofs join retained facts with a newly derived lane", () => {
  const a = coordinate("a");
  const evidence = [cell(a.subject, a.predicate, a.object, { for: ["observed"] })];
  const opposition = always(a, "told false");
  const proof = prove([opposition], evidence, goal(a, "contested"), { maxDepth: 1 });
  assert.equal(proof.source, "derived");
  assert.equal(proof.evidence.for.source, "fact");
  assert.equal(proof.evidence.against.source, "derived");
  assert.equal(prove([opposition], evidence, goal(a, "contested"), { maxDepth: 0 }).source, "depth-limit");
  assert.equal(prove([opposition], evidence, goal(a, "held"), { maxDepth: 0 }).source, "fact");
});

test("mixed-family abduction keeps original thresholds and direct ways to prove the goal", () => {
  const a = coordinate("a"), b = coordinate("b");
  const given = cell(a.subject, a.predicate, a.object, { for: ["observed"] });
  const direct = rule("direct", [goal(a, "told true")], consequence(b, "contested"));
  assert.deepEqual(abduce([direct], [given], goal(b, "stable")), [{
    rule: "direct", needed: [{ ...goal(a, "told true"), status: "present" }], satisfied: true,
  }]);
  const proof = prove([direct], [given], goal(b, "both"), { maxDepth: 1 });
  assert.equal(proof.children[0].rule, "direct");
  assert.equal(proof.children[0].clauses[0].claim.atLeast, "told true");
  assert.equal(proof.evidence, undefined);
});

test("reading aliases cannot disguise a cycle or disable the depth bound", () => {
  const a = coordinate("a");
  const circular = rule("circular", [goal(a, "true")], consequence(a, "held"));
  const result = prove([circular], [], goal(a, "potential"));
  assert.equal(result.source, "failed");
  assert.equal(result.children[0].clauses[0].source, "cycle");
  for (const maxDepth of [-1, 0.5, Infinity, NaN, "16"]) {
    assert.throws(() => prove([circular], [], goal(a, "potential"), { maxDepth }), RangeError);
  }
});

test("backward candidates identify the same named rule as the forward witness", () => {
  const observed = coordinate("observed"), missing = coordinate("missing"), result = coordinate("result");
  const source = [cell(observed.subject, observed.predicate, observed.object, { for: ["observation"] })];
  const rules = [observed, missing].map(premise =>
    rule("shared name", [goal(premise, "potential")], consequence(result, "potential")));
  const proof = prove(rules, source, goal(result, "held"));
  const [present, absent] = proof.children;
  assert.equal(present.rule, absent.rule);
  assert.notEqual(present.ruleId, absent.ruleId);
  assert.equal(present.satisfied, true);
  assert.equal(absent.satisfied, false);
  const conclusion = step(rules, source).find(value => value.subject === result.subject);
  assert.equal(present.ruleId, conclusion.for[0].ruleId);
});

test("abduction distinguishes licensed alternatives with the same name and premises", () => {
  const observed = coordinate("observed"), result = coordinate("result");
  const seed = [cell(observed.subject, observed.predicate, observed.object, { for: ["observation"] })];
  const family = ["held", "both"].map(reading =>
    rule("shared name", [goal(observed, "potential")], consequence(result, reading)));
  const candidates = abduce(family, seed, goal(result, "potential"));
  assert.deepEqual(candidates[0].needed, candidates[1].needed);
  assert(candidates.every(candidate => candidate.satisfied));
  assert.notEqual(candidates[0].ruleId, candidates[1].ruleId);
  assert.deepEqual(new Set(candidates.map(candidate => candidate.ruleId)),
    new Set(fire(family, seed)[0].for.map(witness => witness.ruleId)));
  assert.equal(abduce(family, seed, goal(result, "both"))[0].ruleId, undefined);
});

test("coincident rule IDs retain each exact authored rule in both directions", () => {
  const result = coordinate("result");
  const observed = coordinate("café");
  const seed = [cell(observed.subject, observed.predicate, observed.object, { for: ["observed"] })];
  const rules = [observed, coordinate("cafe\u0301")].map(premise =>
    rule("same rule name", [goal(premise, "held")], consequence(result, "held")));
  assert.deepEqual(ruleDerivationVersions([rules[0], rules[0]]), [2, 2]);
  assert.deepEqual(ruleDerivationVersions(rules), [3, 3]);
  assert.deepEqual(derivation(rules[0], 2), derivation(rules[1], 2));
  const exact = rules.map(candidate => derivation(candidate, 3));
  assert.notEqual(exact[0].ruleExact, exact[1].ruleExact);
  assert.equal(exact[0].ruleId, exact[1].ruleId);
  assert.deepEqual(new Set(fire(rules, seed)[0].for.map(witness => witness.ruleExact)),
    new Set(exact.map(witness => witness.ruleExact)));
  assert.deepEqual(prove(rules, seed, goal(result, "held")).children.map(candidate => candidate.ruleExact),
    exact.map(witness => witness.ruleExact));
  assert.deepEqual(abduce(rules, seed, goal(result, "held")).map(candidate => candidate.ruleExact),
    exact.map(witness => witness.ruleExact));
});
