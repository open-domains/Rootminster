import assert from 'node:assert/strict';
import test from 'node:test';
import { nameProblem, normalizeName } from '../src/lib/subdomain-name.js';

test('names are trimmed, lower-cased and cut to the first label', () => {
  assert.equal(normalizeName('  My-Project '), 'my-project');
  assert.equal(normalizeName('alex.is-cool.dev'), 'alex');
  assert.equal(normalizeName('.alex.'), 'alex');
});

test('names follow DNS label rules', () => {
  assert.equal(nameProblem('a'), '');
  assert.equal(nameProblem('my-project-2'), '');
  assert.equal(nameProblem('a'.repeat(63)), '');
  assert.match(nameProblem(''), /Enter a name/);
  assert.match(nameProblem('a'.repeat(64)), /63/);
  for (const bad of ['-start', 'end-', 'under_score', 'space here', 'émoji']) assert.match(nameProblem(bad), /lowercase letters/, bad);
});
