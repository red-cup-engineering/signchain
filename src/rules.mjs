import {
  address, admitCell, admitTriple, cell, cellSet, knowledgeReading, merge, mergeCellSets,
} from "@red-cup-engineering/signcell";
import {
  exactIdentity, hasFields, readSourceArray, readSourceRecord, semanticId,
} from "@red-cup-engineering/semiotic-content-address-system";
import {
  isReading, knowledgeBottom, knowledgeLeqReading, readingAs, sidesOfReading,
} from "@red-cup-engineering/metrologic/four";

const admittedRules = new WeakSet();
const ruleIds = new WeakMap();
const exactRuleIds = new WeakMap();
const kind = "signchain.rule";

function conditionOf(input, position) {
  const record = readSourceRecord(input, "rule clause");
  if (!isReading(record[position])) throw new TypeError("a rule clause requires a valid FOUR reading");
  return Object.freeze({ cell: admitTriple(record.cell), [position]: record[position] });
}

/** Admit a finite family of threshold clauses and one consequence. */
export function rule(name, antecedent, consequent) {
  if (typeof name !== "string" || name === "") throw new TypeError("a SignChain rule needs a nonempty name");
  const at = Object.freeze({
    kind, name,
    antecedent: Object.freeze(readSourceArray(antecedent, "rule antecedent").map(at => conditionOf(at, "atLeast"))),
    consequent: conditionOf(consequent, "reading"),
  });
  admittedRules.add(at);
  return at;
}

export const always = (at, reading) => rule(`always:${address(at)}:${reading}`, [], { cell: at, reading });

/** Receive a stored rule through the same admission used by its constructor. */
export function parseRule(input) {
  if (admittedRules.has(input)) return input;
  const source = readSourceRecord(input, "stored SignChain rule");
  if (!hasFields(source, ["kind", "name", "antecedent", "consequent"]) || source.kind !== kind) {
    throw new TypeError("a SignChain rule requires the exact original rule fields");
  }
  return rule(source.name, source.antecedent, source.consequent);
}

export const parseRules = input => Object.freeze(readSourceArray(input, "rule family").map(parseRule));

function indexValuation(input) {
  const index = new Map();
  const source = input instanceof Map ? Map.prototype.values.call(input) : readSourceArray(input, "rule valuation");
  for (const raw of source) {
    const value = admitCell(raw);
    const key = address(value), previous = index.get(key);
    index.set(key, previous === undefined ? value : merge(previous, value));
  }
  return index;
}

function readingAt(valuation, at) {
  const key = address(at);
  if (!Map.prototype.has.call(valuation, key)) return knowledgeBottom();
  const value = admitCell(Map.prototype.get.call(valuation, key));
  if (address(value) !== key) throw new TypeError("a rule premise differs from its valuation coordinate");
  return knowledgeReading(value);
}

// Rule identity retains the supplied reading names. Compare points in one
// family so thresholds and consequences can use any admitted FOUR vocabulary.
const covers = (threshold, reading) => knowledgeLeqReading(
  readingAs("knowledge", threshold), readingAs("knowledge", reading));

const holds = (rule, valuation) => rule.antecedent.every(({ cell, atLeast }) =>
  covers(atLeast, readingAt(valuation, cell)));

export const antecedentHolds = (rule, valuation) => holds(parseRule(rule), indexValuation(valuation));

function requireDerivationVersion(version) {
  if (![1, 2, 3].includes(version)) throw new TypeError("unsupported SignChain derivation version");
}

function ruleId(rule) {
  let id = ruleIds.get(rule);
  if (id === undefined) {
    id = semanticId(rule);
    ruleIds.set(rule, id);
  }
  return id;
}

function exactRuleId(rule) {
  let id = exactRuleIds.get(rule);
  if (id === undefined) {
    id = exactIdentity(rule);
    exactRuleIds.set(rule, id);
  }
  return id;
}

function versionsOf(rules) {
  const first = new Map(), colliding = new Set();
  for (const rule of rules) {
    const semantic = ruleId(rule), original = first.get(semantic);
    if (original === undefined) first.set(semantic, rule);
    else if (original !== rule && !colliding.has(semantic) && exactRuleId(original) !== exactRuleId(rule))
      colliding.add(semantic);
  }
  return Object.freeze(rules.map(rule => colliding.has(ruleId(rule)) ? 3 : 2));
}

/** Select exact commitments for every rule in a semantically coinciding family. */
export const ruleDerivationVersions = input => versionsOf(parseRules(input));

function ruleCommitment(rule, version) {
  return {
    ...(version >= 2 ? { ruleId: ruleId(rule) } : {}),
    ...(version === 3 ? { ruleExact: exactRuleId(rule) } : {}),
  };
}

function witnessOf(rule, version) {
  return Object.freeze({
    rule: rule.name,
    from: Object.freeze(rule.antecedent.map(condition => address(condition.cell))),
    ...ruleCommitment(rule, version),
  });
}

/** Project the original v1 premise trace, v2 semantic rule ID or v3 exact rule commitment. */
export function derivation(input, version = 2) {
  requireDerivationVersion(version);
  return witnessOf(parseRule(input), version);
}

function applyRule(rule, valuation, version) {
  if (!holds(rule, valuation)) return Object.freeze([]);
  const [support, opposition] = sidesOfReading(rule.consequent.reading);
  if (!support && !opposition) return Object.freeze([]);
  const witness = witnessOf(rule, version);
  const { subject, predicate, object } = rule.consequent.cell;
  return Object.freeze([cell(subject, predicate, object, {
    for: support ? [witness] : [], against: opposition ? [witness] : [],
  })]);
}

/** Apply a rule against an addressed valuation, validating each consulted premise. */
export function fireRuleIn(input, valuation, version = 2) {
  requireDerivationVersion(version);
  if (!(valuation instanceof Map)) throw new TypeError("an indexed rule valuation requires a Map");
  return applyRule(parseRule(input), valuation, version);
}

export function fireRule(input, valuation, version = 2) {
  return fireRuleIn(input, indexValuation(valuation), version);
}

function consequences(input, valuation) {
  const rules = parseRules(input), versions = versionsOf(rules);
  return cellSet(rules.flatMap((rule, index) => applyRule(rule, valuation, versions[index])));
}

export function fire(rules, valuation) {
  return consequences(rules, indexValuation(valuation));
}

/** Join the current valuation with the immediate consequences of all admitted rules. */
export function step(rules, valuation) {
  const index = indexValuation(valuation);
  return mergeCellSets([...index.values()], consequences(rules, index));
}

export function firedRuleNames(rules, valuation) {
  const index = indexValuation(valuation);
  return Object.freeze(parseRules(rules).filter(rule => holds(rule, index)).map(rule => rule.name));
}

/**
 * Abduction: the rules whose consequence would satisfy a goal, with what each one still needs.
 * The goal is `{ cell, atLeast }`: the cell and the least reading wanted of it. A rule is a
 * candidate when its consequent is that cell at a reading covering `atLeast`; each of its clauses is
 * reported `present` (the valuation already reads at least the clause's threshold) or `missing`.
 * Candidates sharing a displayed name retain the forward witness's rule identity.
 */
export function abduce(rules, valuation, goal) {
  const family = parseRules(rules), versions = versionsOf(family);
  const exact = new Map(family.flatMap((rule, index) =>
    versions[index] === 3 ? [[rule, ruleCommitment(rule, 3)]] : []));
  return abduceIn(indexConsequents(family), indexValuation(valuation), conditionOf(goal, "atLeast"), exact);
}

function indexConsequents(rules) {
  const index = new Map();
  for (const rule of rules) {
    const key = address(rule.consequent.cell);
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(rule);
  }
  return index;
}

function candidatesFor(rules, goal) {
  return (rules.get(address(goal.cell)) ?? []).filter(rule => covers(goal.atLeast, rule.consequent.reading));
}

function abduceIn(rules, index, goal, exact) {
  const candidates = candidatesFor(rules, goal);
  const uses = new Map();
  for (const { name } of candidates) uses.set(name, (uses.get(name) ?? 0) + 1);
  return Object.freeze(candidates.map(rule => {
    const needed = Object.freeze(rule.antecedent.map(({ cell, atLeast }) => Object.freeze({
      cell, atLeast, status: covers(atLeast, readingAt(index, cell)) ? "present" : "missing",
    })));
    const commitment = exact.get(rule) ?? (uses.get(rule.name) > 1 ? ruleCommitment(rule, 2) : {});
    return Object.freeze({
      rule: rule.name, ...commitment, needed, satisfied: needed.every(clause => clause.status === "present"),
    });
  }));
}

/**
 * Backward chaining: a proof tree for a goal `{ cell, atLeast }` by recursive abduction. The
 * root's `source` is `fact` (the valuation already reads it), `derived` (some candidate rule has
 * every clause proved; its `children` list each candidate with its clause proofs), `cycle`,
 * `depth-limit`, or `failed`. When support and opposition establish a claim jointly,
 * the derived node also carries their two proofs in `evidence.for` and `evidence.against`.
 * Combining the two lanes does not spend a rule-application level.
 * Candidate rules carry the same `ruleId` as their forward derivation witnesses.
 */
export function prove(rules, valuation, goal, { maxDepth = 16 } = {}) {
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 0) {
    throw new RangeError("a SignChain proof depth must be a nonnegative safe integer");
  }
  const family = parseRules(rules), versions = versionsOf(family);
  const commitments = new Map(family.map((rule, index) => [rule, ruleCommitment(rule, versions[index])]));
  return proveIn(indexConsequents(family), indexValuation(valuation),
    conditionOf(goal, "atLeast"), new Set(), 0, maxDepth, commitments);
}

const proved = proof => proof.source === "fact" || proof.source === "derived";

function proveIn(rules, index, goal, path, depth, maxDepth, commitments) {
  const claim = Object.freeze({ cell: goal.cell, atLeast: goal.atLeast });
  const key = `${address(goal.cell)}\u0000${readingAs("knowledge", goal.atLeast)}`;
  if (covers(goal.atLeast, readingAt(index, goal.cell))) return Object.freeze({ source: "fact", claim });
  if (path.has(key)) return Object.freeze({ source: "cycle", claim });
  if (depth >= maxDepth) return Object.freeze({ source: "depth-limit", claim });
  const inside = new Set(path).add(key);
  const children = candidatesFor(rules, goal).map(candidate => {
    const clauses = candidate.antecedent.map(clause => proveIn(rules, index, clause, inside, depth + 1, maxDepth, commitments));
    return Object.freeze({
      rule: candidate.name, ...commitments.get(candidate), clauses: Object.freeze(clauses),
      satisfied: clauses.every(proved),
    });
  });
  const alternatives = children.length ? { children: Object.freeze(children) } : {};
  if (children.some(child => child.satisfied)) {
    return Object.freeze({ source: "derived", claim, ...alternatives });
  }

  const [support, opposition] = sidesOfReading(goal.atLeast);
  if (support && opposition) {
    const proveLane = atLeast => proveIn(rules, index, { cell: goal.cell, atLeast }, inside, depth, maxDepth, commitments);
    const forProof = proveLane("potential");
    if (proved(forProof)) {
      const againstProof = proveLane("active");
      if (proved(againstProof)) {
        return Object.freeze({
          source: "derived", claim, ...alternatives,
          evidence: Object.freeze({ for: forProof, against: againstProof }),
        });
      }
    }
  }
  return Object.freeze({ source: "failed", claim, ...alternatives });
}

// Names exported by previous package releases.
export { parseRule as admitRule, parseRules as admitRules };
