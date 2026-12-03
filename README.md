# verifime-crap-gate

A CRAP ratchet gate for TypeScript and Java repositories. It scores each function by complexity and test coverage, then fails a build when the set of high-scoring functions grows or a recorded score worsens.

## What the gate measures

CRAP is computed per function as:

    CRAP = cc^2 * (1 - cov)^3 + cc

where `cc` is cyclomatic complexity and `cov` is the function's coverage ratio (0 to 1). The result is rounded to 3 decimal places. Complexity comes from ESLint, which the gate runs itself, in-process; coverage comes from Istanbul-format `coverage-final.json` files. For Java, both come from JaCoCo XML reports (see Java).

The threshold is 8. A function scoring above 8 is an offender.

## The ratchet

Offenders are recorded in a baseline. The baseline only shrinks:

- A function above the threshold that is not in the baseline fails the check.
- A recorded function whose score rose fails the check. A rise is the current score minus the recorded score, rounded to 3 decimal places, above a tolerance of 0.05.
- A recorded function that now scores at or below the threshold, or that has gone (removed, renamed or merged, so fewer occurrences than recorded rows), is stale. `check` exits 1 until the baseline is regenerated.
- A recorded function that improves but stays above the threshold passes.
- Growth in the baseline needs `baseline --allow-growth`.

Keys carry no line number, so an unrelated edit above a function is not churn.

## Files

### `crap/baseline.tsv`

Tab-separated, one row per scored occurrence of an offender:

    file<TAB>symbol<TAB>score

Generated files write scores with 3 decimal places. The parser accepts any plain non-negative decimal. Lines that are empty or start with `#` are ignored. The file begins with a comment header. A malformed row is an error.

### `crap/unmatched.tsv`

Functions the coverage provider gives no entry for. Each is scored at coverage 0 and joins the ratchet. One row per occurrence:

    file<TAB>symbol

The list only shrinks. An unmatched function that is not listed fails the measure, and a listed entry that now matches is stale.

A function is unmatched only when the coverage has no entry of its own for it (see "How a function is joined to its coverage"). It never takes another function's entry. With Vitest's v8 coverage, the usual cases are:

- class field initialisers and class static blocks, which ESLint counts as functions;
- on Vitest 1 to 3 only: anonymous callbacks, functions inside a function that never ran, and every function of a file no test loads.

### Report

`coverage/crap-report.json` is written by `measure`. Its fields are `summary`, `functions`, `unmatched`, `listedUnmatched`, `staleUnmatched` and `acceptedUnmatched`.

`measure` deletes any earlier report first. It then writes a new report even when it exits 1 (problems, unmatched functions, stale entries, nothing measured). It writes no report only when it throws, for example on missing or unreadable input.

`check` and `baseline` read the report their own measure has just written. `check` also refuses a report made with `--accept-unmatched`, which guards a report that comes from outside the gate.

## CRAP gate

When `check` fails, read the message:

- `NEW OFFENDER` or `REGRESSION`: change the code so the function scores lower. Growth in the baseline needs `npm run crap:baseline -- --allow-growth`, and a reason in the pull request.
- `STALE ENTRY`: a recorded function improved below the threshold or has gone. Delete the line, or run `npm run crap:baseline`.
- `Unmatched function`: the coverage provider has no entry for it. Fix the coverage, or run `npm run crap:baseline` to list it.

`diff` fails when a head file has grown against its base, and leaves the decision to the reviewer.

## How complexity is measured

The gate runs ESLint through its Node API. It does not read your ESLint config and needs no ESLint report. It lints the `scope` directories that exist, with a built-in flat config:

- the typescript-eslint parser;
- the `complexity` rule at `max: 0`, so every function is reported with its cyclomatic complexity;
- inline directives off (`noInlineConfig`), and unused-directive reporting off. A `// eslint-disable` or `/* eslint ... */` comment in your code never hides a function from the gate. ESLint warns that such a comment has no effect; the gate ignores that one warning, and every other message still fails the run;
- files matched by `extensions` only (`.ts` by default), so a compiled `.js` file beside its `.ts` source reports no function;
- ignored: files under `node_modules`, `dist`, `coverage` and `cdk.out` folders, and `*.d.ts` files.

A directory of the default scope that does not exist is skipped. A directory in a `scope` that your config sets must exist: a missing one, or one that is a file, exits 1 with `Invalid <config file>: key "scope" entry "<dir>" is not an existing directory`. When no scope directory exists, nothing is measured and the run exits 1 with `No functions were measured`.

### How a function is joined to its coverage

The lint pass also records where each reported function is declared: where its declaration starts (its `export`, its modifiers and method key, or its `const` statement when that statement declares only this function; with several declarators, the declarator), where its body starts, and where its node ends. A coverage entry belongs to the innermost function whose declaration contains the start of the entry:

- An entry that starts exactly on one of the function's five start points is paired first: its declaration start, its method or property key, its node start, the position ESLint reports it at, and its body start. Vitest 1 to 3 start an entry at the function head, Vitest 4 and 5 mostly at its body, so both are found. Vitest 4 and 5 start the entry of an arrow whose body is another arrow (a curried chain) at its first parameter instead; that entry is found by the next rule.
- Any other entry goes to the innermost function still without one, but only if it starts in that function's head. The head runs from the declaration start to the body's first token after any opening parentheses (so `(e) => (e as Error).message` reaches an entry at `e`), or to the start of the body when the body is itself a function. An entry inside a body is never given to the function around it.
- Each function owns at most one entry. Only a converter's initialiser entry (`<instance_members_initializer>`, `<static_initializer>`) can belong to a class field initialiser or a static block.

So the join does not depend on how long a signature is, on the Vitest version or on the order of the coverage files. When two coverage files cover the same source file, entries with an identical span are merged and their hit counts added; entries with different spans stay separate.

A coverage entry that no function takes is printed before the summary line, as `Coverage entry joined to no function: <file>:<line>:<column> <name>`. It is a notice only: it is not scored and it does not change the exit code. Not listed: placeholder entries for files no test loads, initialiser entries, and the entries Vitest 4 and 5 give each TypeScript `enum` and `namespace` (each compiles to a function ESLint does not report; the lint pass records where they start). On the four Vitest versions the gate is tested with, no other construct produces an entry no function takes.

A complexity message the lint pass recorded no span for cannot be joined: it is a problem, `Complexity message with no function span: was the file linted by the gate?`, and the run exits 1.

Known limit: when one source file is covered both by a package on Vitest 1 to 3 and by a package on Vitest 4 or 5 (only during a migration), the two coverage files start their entries and statements at different places. The entries do not merge, only one of them is used, and the statements of both are counted, so that function's coverage can read low. Move every package to the same Vitest major to remove it.

### How a function's coverage is computed

A function's coverage is the lower of its statement coverage and its branch coverage (`min(stmt,branch)`), and CRAP uses that value. Statements and branch locations count for the function that contains them. An `if` without an `else` has two branch locations: the consequent, and an implicit `else` that Vitest 4 and 5 record with an empty position. The implicit `else` counts for the function that contains its `if`, with its own hit count, so a function that ran down the default path of a guard does not score coverage 0. The same rule can raise a score: an implicit `else` that never ran (a guard that always fired) counts as an uncovered branch. A row whose score rises needs `baseline --allow-growth` on re-baseline.

Known limit: a `?? []` (or another `??`) whose two branch locations both show no hits although the statement ran was seen in a real project and could not be reproduced on a synthetic package under Vitest 4.1 and 5.0. It is not the implicit `else` (a `??` has two located branches), so the gate does not correct it. Such a function can read lower coverage than it earned.

## Commands

Each command runs from the repository root. Each lints and measures itself. Every command also takes `--config <path>`, the configuration file to read (see Configuration).

- `measure [--coverage <path>]... [--accept-unmatched]`: lints, joins the result to coverage and writes `coverage/crap-report.json`. Without `--coverage`, it reads the `coverage` files from the config (see Configuration), which default to `coverage/coverage-final.json` and `cdk/coverage/coverage-final.json`. With `"language": "java"` it does not lint: `--coverage` names JaCoCo XML reports, and the config has no default for them (see Java).
- `check`: runs `measure`, then the ratchet check against `crap/baseline.tsv`. It stops with exit 1, without the ratchet check, when the measure fails.
- `baseline [--allow-growth] [--output-dir <dir>]`: runs `measure` with `--accept-unmatched`, then writes `crap/baseline.tsv` and `crap/unmatched.tsv`. It stops with exit 1 when the measure fails. With `--output-dir`, it writes `baseline.tsv` and `unmatched.tsv` into that directory instead, and leaves `crap/` alone. The growth check still reads `crap/baseline.tsv` and `crap/unmatched.tsv`.
- `diff [--base-ref <rev>]`: compares the working tree's `crap/baseline.tsv` and `crap/unmatched.tsv` with the same files at a git revision. The default revision is `HEAD^1`, the first parent of the checked-out commit (for a pull request check, the first parent of the merge commit). It reads the base with `git`, not from the working tree.
  - A path the revision does not have means the base is absent (the initial freeze), and the comparison passes for that file.
  - A revision that does not resolve, or any other `git` failure, exits 1.
  - A pull request check needs a checkout with `fetch-depth: 2`, so that `HEAD^1` exists.
- `diff --base <path> --base-unmatched <path> [--base-absent] [--base-unmatched-absent] [--head <path>] [--head-unmatched <path>]`: the same comparison with the base read from files. It cannot be combined with `--base-ref`.

`check` and `baseline` write `coverage/crap-report.json` as part of their measure. They never trust a report left by an earlier run.

A consumer adds npm scripts that call the gate, for example `crap:check` and `crap:baseline`. The messages tell a reader to run `npm run crap:baseline`.

## Configuration

The gate reads `crap/config.json` from the directory it runs in, or the file named by `--config <path>` (the action's `config` input), relative to that directory. The path `crap/config.json`, written exactly so, is optional even when named: a missing file means all defaults. Any other path that is missing is an error. Without it, every key has the default below. Every key is optional, and a file that sets none of them behaves like no file.

| Key | Type | Default | Meaning |
|---|---|---|---|
| `language` | string | `"typescript"` | `"typescript"` or `"java"`. With `"java"`, `scope` and `coverage` must be set, `extensions` defaults to `[".java"]` and `anchors` is not used (see Java). |
| `scope` | array of strings | `["src", "lib", "bin", "cdk/src", "cdk/lib", "cdk/bin"]` (none for Java: it must be set) | Repo-relative directories whose files are measured. A file is measured when it sits under one of them. |
| `anchors` | array of strings | `["src", "lib", "bin", "cdk"]` | Path segment names used to join a coverage path from another machine to a measured file. The join tries each anchor segment of the coverage path, last first. |
| `extensions` | array of strings | `[".ts"]` (`[".java"]` for Java) | File extensions measured, each with its leading dot. `.tsx` is measured only when listed. |
| `exclude` | array of strings | `[]` | Regular-expression sources matched against the repo-relative path. A match is not measured. They are added to the built-in exclude, which always applies (tests, mocks, fixtures, generated and build folders, declaration and config files). |
| `coverage` | array of strings | `["coverage/coverage-final.json", "cdk/coverage/coverage-final.json"]` (none for Java: it must be set) | Istanbul coverage files that `measure` reads. For Java, JaCoCo XML reports. |
| `threshold` | number | `8` | A function scoring above it is an offender. It applies to the `measure` summary and to `check` and `baseline`. It must be finite and greater than 0. |

Notes:

- Nested packages are not measured by the default `scope`. List each one, for example `packages/x/src`.
- When coverage paths were written on a different checkout root, the gate joins them to measured files on a path segment. Every segment that join should start on must be in `anchors`. A segment that is not listed drops that coverage, and the function is then reported as unmatched.
- The gate reads the configuration file from the working directory, and the `--config` path is relative to it.
- A key repeated in the file takes its last value.
- The summary fields `over5` and `sumOver5`, and the `over5=` text, keep those names whatever `threshold` is.

Coverage files, highest precedence first: the `--coverage` flag of `measure`, then `coverage` in the config, then the default.

The gate validates the file before it runs any command. It exits 1, naming `crap/config.json` and the key, when:

- the file is not valid JSON, or is not a JSON object;
- a key is not in the table above;
- `language` is not `"typescript"` or `"java"`;
- `language` is `"java"` and `scope` or `coverage` is not set;
- a value has the wrong type;
- `scope`, `anchors`, `extensions` or `coverage` is an empty array;
- a `scope` entry is not a repo-relative directory, an `anchors` entry is not one path segment name, an `extensions` entry does not start with a dot, or an `exclude` entry is not a valid regular expression.

The baseline and unmatched files do not record the threshold. Changing `threshold` changes which functions are offenders, so regenerate both files after a change.

## Java

Set `"language": "java"` in `crap/config.json` to score Java methods. The gate then reads JaCoCo XML reports and does not run ESLint, so a Java repository needs no `npm install`, no ESLint and no TypeScript. The gate itself still runs on Node, through the action or `npx`. The commands, the baseline and unmatched files, the threshold and the exit codes are the same as for TypeScript.

```json
{
  "language": "java",
  "threshold": 5,
  "scope": ["app/src/main/java", "core/src/main/java"],
  "coverage": [
    "app/build/reports/jacoco/test/jacocoTestReport.xml",
    "core/build/reports/jacoco/test/jacocoTestReport.xml"
  ]
}
```

- `scope` lists the source root of every module, for example each `src/main/java`. There is no default. Every entry must be an existing directory, or the run fails with the same message as for TypeScript. A class is measured when its package path and source file name name a file under one of these roots.
- `coverage` lists the JaCoCo XML report of every module. There is no default. The `--coverage` flag of `measure` overrides the whole list, and names JaCoCo XML files. When it names a different list, `measure` prints `--coverage overrides the configured coverage: reading <n> reports from the flag, <m> configured reports ignored` first. `check` and `baseline` always read `coverage`.
- `extensions` defaults to `[".java"]`. `exclude` is matched against the repo-relative path of the source file. The built-in TypeScript exclude does not apply. `anchors` is not used.
- `threshold` works as for TypeScript. The example uses 5.

The advice in a failing check's messages says to run `npm run crap:baseline`, which is a script in a Node repository. A Java repository has no such script: run the `baseline` mode through the action, or through `npx` (see Use as a CLI), to regenerate `crap/baseline.tsv`.

### How a method is scored

JaCoCo lists every method of every class with its complexity and its line and branch counters, so the gate parses no source.

- `cc` is the method's `COMPLEXITY` counter (missed plus covered).
- `cov` is the lower of the line ratio and the branch ratio. A method with no branches uses the line ratio.
- The score is the same formula as for TypeScript: `cc^2 * (1 - cov)^3 + cc`, rounded to 3 decimal places.
- A row's file is the repo-relative path of the source file. Its symbol is `Class#method(parameter types)`, with simple type names, for example `Pricing#price(String,int)`. A nested class is `Outer.Inner`, an anonymous class is `Outer.1`, a constructor is `<init>` and a static initialiser is `<clinit>`. The row has no line number, so an edit above a method is not churn.
- Every lambda in a method shares one key, `Class#method$lambda`, with no index and no parameters, and each lambda is one row.
- JaCoCo lists every method, including those of classes no test loads, so `crap/unmatched.tsv` stays empty.

A class is skipped, and counted, when its source file name does not end in a configured extension, when it has no source file name (compiled without debug information), when no file under any `scope` root matches its package and source file name (generated code is usually here), or when the matching file is matched by `exclude`. Each run prints one line before the summary line (the action also shows it in the job summary when at least one class was skipped):

    Classes skipped: 1 (0 not-Java, 0 no source file name, 1 source not found under any scope root, 0 excluded)

A report that scores no method fails the run and names these counts, so a wrong `scope` or `extensions` cannot pass as an empty report. A method that lacks a counter the score needs, a report that cannot be read or parsed, a source file found under two `scope` roots, and a method listed twice are problems. Each fails the run and names the report.

### Gradle

Apply the `jacoco` plugin in every module, write the XML report, and run the report after the tests:

```groovy
plugins {
    id 'java'
    id 'jacoco'
}

test {
    finalizedBy jacocoTestReport
}

jacocoTestReport {
    dependsOn test
    reports {
        xml.required = true
    }
}
```

Run `./gradlew test` (or `jacocoTestReport` after `test`) before the gate, so the reports exist. The default report path is `build/reports/jacoco/test/jacocoTestReport.xml` in each module.

A Quarkus test module may show no coverage with the plain `jacoco` plugin, because the tests run the application in their own class loader. Add the Quarkus JaCoCo extension to that module's test dependencies and list the report it writes in `coverage`.

With Maven, the `jacoco-maven-plugin` with its `prepare-agent` and `report` goals writes its HTML, XML and CSV reports into `target/site/jacoco` (the defaults). The `report` goal binds to the `verify` phase by default, so the XML report appears after `mvn verify`, not after `mvn test`. To get it after `mvn test`, bind the goal to the `test` phase:

```xml
<execution>
  <id>report</id>
  <phase>test</phase>
  <goals>
    <goal>report</goal>
  </goals>
</execution>
```

List the XML file from `target/site/jacoco` of every module in `coverage`.

### Known limits

- JaCoCo reads complexity from bytecode, so a method's `cc` can differ slightly from its source complexity. The score uses the bytecode value.
- Lambdas share one key per enclosing method. Two offending lambdas in one method are two rows with the same key.
- Two overloads whose parameter types share a simple name (for example `a.Foo` and `b.Foo`) share one symbol.
- Generated code outside the `scope` roots is skipped and counted, not scored.
- A source root that is not in `scope` hides its methods: they are skipped and counted, not scored. List the source root of every module.
- A Kotlin or other non-Java source file is skipped unless its extension is in `extensions`.

## Exit codes

- `0`: pass.
- `1`: any failure. This includes missing input, nothing measured, an unmatched function that is not listed, growth against the baseline, a malformed file, a failing `diff` and a usage error.

## Use as a GitHub Action

The action runs the bundled gate on the runner's Node 24. It needs no `npm install`, no ESLint and no TypeScript in your repository. Your coverage must exist before the action runs, as `coverage/coverage-final.json` (or the files in `coverage` of your config). For Java, run the tests and the JaCoCo report first (see Java); the action needs no JDK.

Pin the action to an exact release tag, written `@vX.Y.Z` below (replace it with a tag that exists). Never pin to a moving major tag, and never to a branch or to a commit on `main`: `main` does not contain `dist/`, so only a release tag (or the release commit it points to) runs.

### Inputs and output

| Input | Default | Meaning |
|---|---|---|
| `mode` (required) | none | `measure`, `check`, `baseline` or `diff`. |
| `config` | `crap/config.json` | The configuration file. |
| `base` | `HEAD^1` | `diff` only: the revision whose `crap/` files are the base. Other modes ignore it and print a `::warning::`. |
| `output-dir` | none | `baseline` only: write the regenerated files here instead of `crap/`. A relative path is relative to `working-directory`. Other modes ignore it and print a `::warning::`. |
| `working-directory` | `.` | The directory to run in, relative to the workspace. |

The `summary` output is one line. With exit code 0 it is the last standard output line. With any other exit code it is the last standard error line that is not a `::` annotation. Each falls back to the other stream when it has no line. The action also writes a short job summary. Its exit code and messages are the CLI's for the same mode. With `GITHUB_ACTIONS=true`, which the runner sets, a failing `check` or `diff` also writes `::error` annotations. Under a `working-directory` other than the workspace root, the action prefixes each annotation's file path with that directory, because GitHub reads it from the root.

### The two consumer jobs

```yaml
jobs:
  crap-ratchet-gate:
    name: CRAP ratchet gate
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - run: npm run test:coverage # writes coverage/coverage-final.json
      - uses: Greengate-Fintech/verifime-crap-gate@vX.Y.Z
        with:
          mode: check

  crap-baseline-diff:
    name: CRAP baseline diff
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 2 # mode diff reads HEAD^1
      - uses: Greengate-Fintech/verifime-crap-gate@vX.Y.Z
        with:
          mode: diff
```

When tests run in another job, upload `coverage/` there and download it before the gate:

```yaml
      - uses: actions/download-artifact@v8
        with:
          name: coverage
          path: coverage
```

Use `working-directory` for a package that is not at the repository root. The config, baseline and coverage paths are then relative to it.

### Regenerating the baseline in CI

`baseline` mode with `output-dir` writes the regenerated files for you to download. It never commits. It needs the same checkout, install and coverage steps as the `check` job above, so that the same coverage exists. Add them before this step:

```yaml
      - uses: Greengate-Fintech/verifime-crap-gate@vX.Y.Z
        with:
          mode: baseline
          output-dir: ${{ runner.temp }}/crap-baseline
      - uses: actions/upload-artifact@v7
        with:
          name: crap-baseline
          path: ${{ runner.temp }}/crap-baseline
```

Copy `baseline.tsv` and `unmatched.tsv` from the artefact into `crap/`. Growth is refused as in the CLI, and the action has no `allow-growth` input: a re-baseline that grows the baseline is run locally with `--allow-growth`, with a reason in the pull request.

### Keep the pin current

The gate is pinned in two places: `uses: ...@vX.Y.Z` in the workflow, and the `package.json` pin (see Use as a CLI). Dependabot's `github-actions` ecosystem moves only the first, and its `npm` ecosystem moves only a dependency. The aim is one pull request that moves both.

Do not add new `npm` and `github-actions` entries for this: Dependabot rejects two entries with the same ecosystem, directory and target branch. Change the entries you already have. Each gains `multi-ecosystem-group: crap-gate` and a `patterns` list that names only the gate, and the file gains the group:

```yaml
version: 2
multi-ecosystem-groups:            # added
  crap-gate:
    schedule:
      interval: weekly
updates:
  - package-ecosystem: github-actions   # your existing entry
    directory: /
    patterns:                           # added
      - "Greengate-Fintech/verifime-crap-gate"
    multi-ecosystem-group: crap-gate    # added
  - package-ecosystem: npm              # your existing entry
    directory: /
    patterns:                           # added
      - "verifime-crap-gate"
    multi-ecosystem-group: crap-gate    # added
```

Once an entry joins the group, the group's `schedule` applies to the grouped update; the entry may keep its own `schedule` or drop it. The entries' other settings and groups stay as they are.

Two things about this setup are not yet proven:

- That Dependabot pairs the gate across the two ecosystems and raises one pull request that moves both pins.
- How `patterns` affects the other dependencies of an entry. It may leave them to their own pull requests, or pull them into the group's pull request.

Until both are proven on a real repository, check that the first group pull request moves the two gate pins and the lockfile, and nothing else. The pin-parity check below fails CI whenever the two pins differ, whatever Dependabot does.

A tag that changes any score is released as "Score impact: changing" (see `CHANGELOG.md`). Read the note before you merge the bump.

### The pin-parity check

Before it runs any mode, the action reads the `package.json` in its `working-directory` and fails when the gate is pinned there to a tag other than the action's own version. This stops a local `npm run crap:baseline` on one version from writing a baseline that CI, on another version, rejects.

- A pin is `verifime-crap-gate#<tag>` in a git source: `github:<owner>/verifime-crap-gate#<tag>`, or `git+https://<host>/<owner>/verifime-crap-gate(.git)#<tag>`. In a dependency value, the `<owner>/verifime-crap-gate#<tag>` shorthand is a pin too. A web link with an anchor (`https://github.com/<owner>/verifime-crap-gate#<anchor>`) is not a pin. Owner and repository names match without regard to case.
- The check reads the values under `dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies` and `scripts`. It does not read `overrides` or `resolutions`. A script with an old `npx` pin counts, so the check also catches a pin left behind in a script.
- The expected tag is `v` plus the action's version, compared exactly. The tag `1.3.0` (no `v`) does not match `v1.3.0`.
- No `package.json`, or no pin in it: the check passes without a message.
- A `package.json` that is not valid JSON, is not a JSON object, or cannot be read: the check fails. It never skips a file it cannot read. A leading UTF-8 byte order mark is accepted, as npm accepts it.
- Every stale pin is reported, with the file (relative to the workspace, so an absolute `working-directory` shows no runner path; a directory outside the workspace shows the input as given), the section and key, the tag found and the tag expected. Under GitHub Actions each message is also an `::error` annotation on `package.json`.
- The check reads only the working directory's `package.json`, not one at the repository root.

To fix a failure, set the named pin to the expected tag, and run `npm install` so the lockfile follows.

## Use as a CLI

Pin the CLI in the consumer's `package.json` as a `devDependency`, at the same tag as the workflow's `uses:` pin. The tag's tree contains `dist/` and the package has no install script, so `npm ci` installs it without a build:

```json
{
  "devDependencies": {
    "verifime-crap-gate": "github:Greengate-Fintech/verifime-crap-gate#vX.Y.Z"
  },
  "scripts": {
    "crap": "crap-gate check",
    "crap:baseline": "crap-gate baseline"
  }
}
```

The package's `bin` is `crap-gate`, which is `dist/cli.cjs`, so the scripts call it by name. The gate's advice text tells a reader to run `npm run crap:baseline`; `npm run crap:baseline -- --allow-growth` forwards the flag. A `devDependency` is a dependency that Dependabot can read and move, which a tag inside a script string is not (see Keep the pin current). The action checks the two pins hold one tag (see The pin-parity check).

A repository with no `package.json` (a Java repository, for example) runs the CLI once, with nothing installed:

    npx --yes github:Greengate-Fintech/verifime-crap-gate#vX.Y.Z check

## The bundle

`dist/` is generated and is not committed on `main`. `npm run build` produces it, with esbuild, from `src/`. The release workflow commits it on the release commit that a release tag points to (see Releasing). The bundle has three files:

- `dist/cli.cjs` bundles the gate, ESLint, typescript-eslint and TypeScript. It has no static `require` of a module that is not a Node built-in. ESLint and TypeScript keep dynamic loading sites (`require`, `import()`, `createRequire`) in the bundle, and the gate's options never reach them: it does no config lookup and loads no plugin from the project (the lint pass registers only the gate's own companion rules). So it never resolves a module from the project it measures. A project with a different TypeScript, its own ESLint or its own ESLint config gets the same result.
- `dist/action.cjs` is the action entry. It requires `./cli.cjs`, so the toolchain is bundled once.
- `dist/THIRD-PARTY-LICENSES.txt` lists every package bundled into the CLI, with its version and licence text.

### Why `main` has no `dist/`

- `main` never contains `dist/`; it is gitignored.
- Each release builds `dist/` and commits it on a release commit that only the release tag points to. That commit is never merged back into `main`.
- Consumers pin the exact tag, so the tagged tree carries the bundle and both the action and `npx` work.
- Dependabot bumps stay green with no rebuild step, and git history does not grow with every toolchain bump.
- History from before this change still holds `dist/` and is not rewritten.

The build is reproducible: a pinned esbuild, no timestamps, no absolute paths, no source maps. CI builds twice on a clean runner and fails when the two outputs differ. A change to `src/` or to a dependency needs nothing extra: a Dependabot bump goes green on its own.

## Development

    npm ci
    npm run typecheck
    npm test
    npm run build

`npm test` builds `dist/` first (a Vitest global setup), so the bundle tests always run against the current source. Run `npm run build` yourself before using `dist/` directly, for example `node dist/cli.cjs measure` or `uses: ./` in a local action run. `dist/` is ignored by git.

## Releasing

A release is cut by the `Release` workflow, never by hand:

1. In a pull request, set the `version` in `package.json` and add a `## [X.Y.Z] - YYYY-MM-DD` section to `CHANGELOG.md`, starting with the `Score impact:` line. Merge it.
2. Run the `Release` workflow (Actions tab, Run workflow) on `main` with `version` set to `X.Y.Z`, without the `v`.

The workflow fails if the tag exists, if `package.json` differs from the input, or if the CHANGELOG section is missing. It then runs `npm ci`, `npm test` and `npm run build`, smoke tests the built CLI, commits `dist/` on a release commit whose parent is the `main` head, tags that commit `vX.Y.Z`, pushes only the tag, and creates the GitHub release with the CHANGELOG section as notes. No branch holds the release commit, and a tag is never moved.

A pull request that changes `release.yml`, `scripts/release-*.sh`, `build.mjs` or `package.json` runs the same steps as a read-only dry run, which stops at a local tag and pushes nothing. A release runs only from `main`.

## The gate on this repository

This repository runs its own gate on `src`, with `crap/config.json`, `crap/baseline.tsv` and `crap/unmatched.tsv`. Two CI jobs run it from source with `tsx`:

- `CRAP ratchet gate` runs the tests with coverage (`npm run test:coverage`, which writes `coverage/coverage-final.json`), then `npm run crap:check`.
- `CRAP baseline diff` checks out with `fetch-depth: 2`, then runs `npm run crap:diff`.

Run the same locally with `npm run test:coverage && npm run crap:check`.

Three more CI jobs prove the bundle: `Build is reproducible` (two clean builds give identical hashes), `Action end to end` (on x64 and arm64: it builds `dist/`, then runs the action from this checkout, all four modes, against the synthetic project in `test/e2e/project`, with a negative case that must fail) and `npx from packed tarball` (`npm pack` of a fresh build, run through `npx` in a clean directory, which proves the `bin` and `files` wiring).

See `CLAUDE.md` for the rules this public repository follows.

## Licence

Apache-2.0. See `LICENSE`.
