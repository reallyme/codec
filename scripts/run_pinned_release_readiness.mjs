#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createHash, timingSafeEqual } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, mkdtempSync, openSync, readSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { resolve, sep } from "node:path";

// Verify the immutable official package before executing its runner. Local
// checker/module digests remain review tripwires; the package runner supplies
// the core and enforces proof that every applicable source policy was invoked.
const RELEASE_READINESS_COMMIT = "5948aa9ef6927dd1f3c3e546a0c23b72fe5f252e";
const RELEASE_READINESS_CORE_SHA256 =
  "74223345c31a1bb8018139b0e2626d2127900ec7fac20315142e551d86c08e6d";
const LOCAL_CHECKER_SHA256 =
  "1a8f7472657f033f24531d417f95caa1f49657628b3b713bdcfce1e2a7d8c1da";
const RELEASE_READINESS_CORE_URL =
  `https://raw.githubusercontent.com/reallyme/release-readiness/${RELEASE_READINESS_COMMIT}/core.mjs`;
const RELEASE_READINESS_RUNNER_SHA256 =
  "3b2bbaa0220553f67e5035988e38e01d10cf66ff97bacbbf49b95f43f015a53f";
const RELEASE_READINESS_PACKAGE_SHA256 =
  "7b398e09ad473b6bca7670fdb687698dcf4dc76f77ceede8cd47015f6bdbdc26";
const RELEASE_READINESS_SUPPORT_FILES = [
  ["scripts/android-publication.mjs", "539660a91b7b9150a9d85cafff35c5bbefd97a57541d2343f55f1d1243e3be7b"],
  ["scripts/android-runtime.mjs", "5e80d5dee4a1ac225dfe155dd6d5477e1c52bc18be103f7b6fef181a0d4cb3c9"],
  ["scripts/architecture-capabilities.mjs", "2026cd907700a1e6fd4d190f02fb6bf75c4f825a845d6dd343e928fafe293930"],
  ["scripts/architecture-graph.mjs", "7b8da364c0538a66bcead657ccf7aef06f5da58f2e30a34e0e8b69fb17a257c7"],
  ["scripts/capability-ownership.mjs", "5b87f2827d25d0e7f2d49c60f26dedc7d7128f4edb713009c2295c87200118c1"],
  ["scripts/cargo-dependencies.mjs", "dac49f5c1840fd6bcb7f41cd3a8351979c1a2d85ee49b3dd18f37bf361305c5a"],
  ["scripts/cargo-manifests.mjs", "ed761e98adfd722be9f301ac52c86a57f7810092ea146c82ba77de299b77013e"],
  ["scripts/cargo-resolution.mjs", "3ee6b91318f4d0e35d8b6cb895e57267ac74e7109120daca0924236be6e1b9d6"],
  ["scripts/check-before-push.mjs", "17de38284d5a654e296898ee0e25b73a98846ad2b7368e805fc0a5c221ed534e"],
  ["scripts/codec-framing.mjs", "6d0196c6e143b8252596027f45be23bf7c76c324bd5cb3ed7e53d70356c45e22"],
  ["scripts/consumer-reports.mjs", "901b4de8acea3dbf1d05259442f6881b2f7037d2fcdb69da4b104e64b62c9b7d"],
  ["scripts/contract-primitives.mjs", "168e068b44e95a3ad80da1016401dfade3b0888ad4bc0fcc16abeb687c3d55f8"],
  ["scripts/core-archetypes.mjs", "3ef69b2ce5d20517464d23e528c64a979b82aab9a35a34bf76d9ec723358eefa"],
  ["scripts/core-assertions.mjs", "d06e124444126932455fcdd1440dc625a484f0674651c45f74efb1c2861fe647"],
  ["scripts/core-buffa.mjs", "d59ae07eeaec9176c3f60814f6236549a1c602a8e77b78154f089d9e20348872"],
  ["scripts/core-cargo.mjs", "71491cb21b7965703d93f17fc47490d39b08a026109e55cf28b342aa6b8a9a19"],
  ["scripts/core-consumer.mjs", "af1485b7abcdc92a016e08b3c02d9813fbc2288ceb75fbace0a7c581b2ba6500"],
  ["scripts/core-freshness.mjs", "5b6b6cd795926bf9934f875780a1a7be573b76ddeb5db2b14cb668f7bd417aec"],
  ["scripts/core-hardening.mjs", "356392c8cfa3495d05a0e91805e3ca8afdd575c78d74f64771c6e524482565dc"],
  ["scripts/core-inventory.mjs", "53235815495238eeca7fc4d3b5ebfd2a6b8ca4920d0dfc0bd9134d7f9555cae4"],
  ["scripts/core-kotlin-source.mjs", "7577dcbe7cc9b3d28f667e06b6a70bf66fd2f05d59c85b2279185324d01be957"],
  ["scripts/core-protobuf-release.mjs", "3119030bf9bd927465d98fa2a888868ed8e5fe04c38b16bfe87a5309fc97860b"],
  ["scripts/core-protobuf.mjs", "5860b3142586888498aa1abc2e1c6d6f3d1074a5884662c22cb373ad67e1154c"],
  ["scripts/core-provider.mjs", "29e5a2b52e0062af6721b2c6dd1f04b956154a489dcb64e9882f74ad50779e95"],
  ["scripts/core-repository-io.mjs", "e2644d5ebdaf1f335328ee3a75647eaab4ede579711d315cfb68d839263a85a2"],
  ["scripts/core-repository-shape.mjs", "4e2068ac9f7941f77e38895cd7e53c5651b54f262bd456ce7a8f908806720dbb"],
  ["scripts/core-rust-release.mjs", "0f50fa663edbd6b76ab3d6dee0b5ac84f4322b25de273a2a9d4eb78f8aafa064"],
  ["scripts/core-rust-source.mjs", "496bd101e461d47cff11b14cf7037956a7b6940505a43a3d83bedf9e13becd0b"],
  ["scripts/core-schema.mjs", "e34318cc67b2dc35c1705532479ef17eee51edcf3798728f775000f2b255a176"],
  ["scripts/core-scrub.mjs", "126e7acfc5940fa53b86d432cfb1e62e2e5f90188eec4dea559890530cf8d9ce"],
  ["scripts/core-sdk-source.mjs", "1663511f417e6561c3ea56158d843a860a1833c499fe2826d469ee032a0e2fc9"],
  ["scripts/core-source-limits.mjs", "ffd35807aea8f0d3d491660f77f277457ddbd7c810ff225a7c078d834f928343"],
  ["scripts/core-source-policies.mjs", "9c90c92a1489b3734296f74090db91aa4595ad32e4ea38eae55b09618c2fc83d"],
  ["scripts/core-source-state.mjs", "4c4a5c0c04fb9e57b946858a5b9b46758761ac42dfba5843385eb3d43c5fb132"],
  ["scripts/core-v10-policies.mjs", "eb203520a6e210d93e8902204f0fe050587c8f5392b1b2dd5cd0201e6df2b171"],
  ["scripts/core-versions.mjs", "5278ed02553f0f571e4ed51e9cd96e7f28af45d2e696f595c6c47ec75958754b"],
  ["scripts/core-workflow-evidence.mjs", "e37f15f2aa915b9bac1e6dad5fccabb87e5e37b010f4c53feb62895c2f3472ee"],
  ["scripts/core-workflow-jobs.mjs", "edae5e107c44362af4a96ede575d790bc43ae66f00f035795593cad396f2dd7b"],
  ["scripts/core-workflow-paths.mjs", "397190f87ab0b2fedd6c31cc7986b9a097534a1897750eecce4677c15529962a"],
  ["scripts/core-workflow-scalars.mjs", "10f04817096a9f9fd9abcb632cfd212527985f7ecb12363bcf3911a484f5062a"],
  ["scripts/core-workflow-steps.mjs", "0cb0efacfb2654f9833a450ed7832a35308a3cc006afb3a50956c2df768c1c27"],
  ["scripts/core-workflow-tools.mjs", "e113c82aa83e3595a7a89aab09a4215ad8615ef334536ec0db406e6bf5c828ba"],
  ["scripts/core-workflows.mjs", "7055c5733cfff7f284f74bce5fe3f0be12aa67853bf0864b305fdb86d2cffa5e"],
  ["scripts/cose-callbacks.mjs", "e480a2c282a90dca5f569248c72545da8432e35e543f0806fd9100d98511c7d7"],
  ["scripts/cose-native.mjs", "3ccbb097d37e6cc8be13a251765c646ecc1bdec5811fef85cb276823e80a7b29"],
  ["scripts/cose-projections.mjs", "72f0338b5f7a0435ef66392eba27eb8d40f29ba46fce3539ec5c4d6fd979eb80"],
  ["scripts/dependency-compatibility.mjs", "d825c1023983ca13121508c73c3da94fe2ca4791d58e0e31269c963fcbd378dd"],
  ["scripts/dependency-holds.mjs", "05f6256a0a4478e107b93d3906a794bb8ddb27a37a18c52b1c817ae5ad8d8962"],
  ["scripts/dependency-maintenance.mjs", "e7e8ca267a2f8bfcef936f3f390707deb4c453fa714f626718702447b9107015"],
  ["scripts/dependency-metadata.py", "4c01a8ce235f0475f931924117424abf52effaaa8acbd66784ae19c2efa87fb0"],
  ["scripts/dependency-ranges.mjs", "ff1836ba1b55c88a91469bc74854d23308ba441df50989b9b05cad12c84ec07f"],
  ["scripts/dependency-selection.mjs", "ea8825b40de67ede629c81de85932919b6d39bf5a7a1f81caec8051f71a8478f"],
  ["scripts/dependency-stages.mjs", "c0830640ba174e2724bdf6a75ee8faed81c963df5bea7c95bf5e3e28e5fc18c7"],
  ["scripts/dependency-updates.mjs", "eb5f4dc38aef38112f7b17a2996df1eb2b489916e4f1f03b452bd1f50fa57203"],
  ["scripts/dependency-versions.mjs", "e9e152632ac631cf944943ee343a4b201653ca319e95a2714d9a0673905c9c44"],
  ["scripts/descriptor-set.mjs", "4e99ba282a4ce64c058bed7cd2907fddb9f4acabef2d2fbcb87d11178be74a53"],
  ["scripts/diagnostics.mjs", "b0d76ddc45712404a1d257d39f355e7e3183261afe125cdd0bae8433f21a5396"],
  ["scripts/documentation-policy.mjs", "4fa4bd08e01bca59e9ef3c80e331c371b56ab769195be84366f5a71a6c548859"],
  ["scripts/ecosystem-regression.mjs", "fdff16cd917f9cf5585ef70db556191ba2acc04e44d46dcf7665866cbf8e615f"],
  ["scripts/gradle-inventory.mjs", "b4b85e273791e9a6298b9d66ffd3016b4e74356e5308e47fc3d172ef66d7bfdc"],
  ["scripts/guarded-json.mjs", "54c06e4c8ddc5eec1c6362dbe4800d29be6cfb5903b302bd22242b31d5cb79b6"],
  ["scripts/isolated-regeneration.mjs", "9d30ee965710ffd8ae66632975df0948814ff24bf57ece9c1203a4f956e566a0"],
  ["scripts/javascript-evidence.mjs", "d5753d4a438b7092997ec546be8731bd72e6420bca8c54c9bf1380f3f29d0c75"],
  ["scripts/javascript-module-scope.mjs", "e991bcb75e7a6707567cfe2948f18b972a2f038f39c12c9da858a6ec31411319"],
  ["scripts/javascript-projections.mjs", "3fddba5d3f8310bca05bb7e3f0b9440ff69ea157ab0cc69e240187b4857a7016"],
  ["scripts/javascript-roles.mjs", "110c7c6aff41fdcb8866ad2348ad76269a83c33169547dc2eeed189d3200565e"],
  ["scripts/jose-json.mjs", "f160e3977d89c3072fc18b07f369c9f93b25cc553101b49071b6cf1828e59b2e"],
  ["scripts/jose-views.mjs", "59fcf7fd801129fd9faf03402e66ddb4d8322602b55fad58a362444721129797"],
  ["scripts/npm-declarations.mjs", "a3c49d541ba1666682fa7ccbe81dcbff3ff2a360d148f083b2dbaf2f44111a66"],
  ["scripts/package-verification.mjs", "4a1aa8b9ca5b0e0e641cc37f4cb4daa69b87c8c2e92683589bd845f135043dc5"],
  ["scripts/panic-safety.mjs", "e4a1c8956deaad27b58fc2ac2bcb37d6e0642e2ed528c601fcfc411a1c5512b4"],
  ["scripts/protobuf-bindings.mjs", "39bcb63357802d7cd4d1b40cc0d0ac1b508c9bdf31bb65ac1e8d5de435af2561"],
  ["scripts/protobuf-buffa.mjs", "e5a143cf5f95a2accbdc9a7761b062398f4a2a05475041b1c81b4cc67f007f4e"],
  ["scripts/protobuf-cose-sdk.mjs", "7ee955d83d34d1c676d2b5d39a91fe04feef51ba01b2f9e9ba87fbb589168355"],
  ["scripts/protobuf-cose.mjs", "bd62808089cdc7afb420f2bd14d2fde06fe26712ef7b1f5b9e7d8d9857a4f73c"],
  ["scripts/protobuf-declarations.mjs", "c38951133e2f31af9f148e99958a75fdca7c6d1a8c5f72810488a55b15ac6693"],
  ["scripts/protobuf-framework.mjs", "6569c221c21a80ca3dbf80dd3d9511b0a0692eafb6954b3f9e01d016301ccef6"],
  ["scripts/protobuf-jose-rust.mjs", "9ca828b2bb1ad676dd4b6d16a269fdccec20e0df275f062f2a40e2e8b83f0198"],
  ["scripts/protobuf-jose-sdk.mjs", "b8e7d950e93b28a445a4c83fff28a3e5690438f2808e8bf3baf419f7742b07c5"],
  ["scripts/protobuf-json.mjs", "2b06c897cae500758c49bc553726329cc0cc79606d2c06449df364e8c9fd83c4"],
  ["scripts/protobuf-lex.mjs", "29e41fdea715f454e2c55f442cc8e01c63efbebdee6106af418f8c77bc962646"],
  ["scripts/protobuf-ownership.mjs", "109bc929d4c609ecae545848c76906275c284508be41f5eff1551ed1a2f22bca"],
  ["scripts/protobuf-package-surface.mjs", "e0a572e48ecd698d87ae52c1c19cf23ff9197110ef2052f1d10035fe836bf4e2"],
  ["scripts/protobuf-projections.mjs", "4fc75148215648bd0186949e28718663950a2e11df4af1df9900f9890599a937"],
  ["scripts/protobuf-python.py", "1dd08fe5b9b353a3fcde5361af77a2fa1e7740b036f6acadfa344ab5f8a36fdb"],
  ["scripts/protobuf-runtime.mjs", "82af905078ace31c71316d31a0f7eb1cb39b7b4085cee5c695641a6b38a618e6"],
  ["scripts/protobuf-rust.mjs", "ae2a8f21f47be06854982997afdf2ca42dd0157e4d6fac70b8bb416016dbf469"],
  ["scripts/protobuf-source.mjs", "d5b1ec62952fa24ce6faf7c7b4b08a3ff9634512a4b7aa8f74e1e2e20a9c410f"],
  ["scripts/protobuf-typescript.mjs", "461ff0ccfc9d5c223ba38a33c1f110aabc4c167f07bc6a038efd425d6b19979f"],
  ["scripts/protobuf_python_roles.py", "c4efe6e9cf4cbdf05f4d78149e48336f3fd348b1593b80c6805738a0afbc4173"],
  ["scripts/provenance-inventory.mjs", "e41b5ebace9f5c237df53b89baadf418be74395a92861714834a56942d54a06d"],
  ["scripts/provenance.mjs", "905132ad804190cd034856d70d1768aa151a66bbd2c029c7ff486970ed260fd1"],
  ["scripts/public-ci.mjs", "1d22c142b996f83b5d711504ccc368be1bdfb5f2e10aaefca98005d1f0f6286c"],
  ["scripts/public-release.mjs", "edc9f78ae8dde5bcc0d1e556b47b8ab15809346e2177467a5752d8583c46f74a"],
  ["scripts/public-repo-policy.mjs", "6ab3e85f5bc49e4af13d14c3648ad60a8137dc76dc6095be1dd261e99c9891e5"],
  ["scripts/publication-paths.py", "34de1a347aae95feb873f978ccf1357e5c9ee0d668965c669f636163c6eabe18"],
  ["scripts/release-config.mjs", "75a75f134860ffb5fe95e83b56f50ccfe7c683cf02c02d5924c4003308ad311e"],
  ["scripts/release-evidence.mjs", "9995545258ac0af87f60674cb56c1a6756ca1de62054927fa90c47d0ea17fb17"],
  ["scripts/release-workflows.mjs", "218a0830d185b88b5f5637edc053364d6628561e53056ab0d2e15edf6146a071"],
  ["scripts/repository-privacy.mjs", "878906732964991aa2f06332446137accc6f697b5211e34abbc60fe8e3b8d843"],
  ["scripts/resource-guarantees.mjs", "29096b63abf2435557db37de05255fe63c705137cd70a1c7a0679fc31e427367"],
  ["scripts/rust-exports.mjs", "b76d4e31311657ffc2f7256050bdb4ee7270275b5ca83e5e86cce7a364a692a0"],
  ["scripts/rust-fixtures.mjs", "d155ede2d05d8de461d1289c921f880b134987546a8dd27c606dc616852944e4"],
  ["scripts/rust-signatures.mjs", "a517ebf7026bd8c5480407f45e81200cf58e4226a1b7549a4a6d5bb9c601a948"],
  ["scripts/rust-string-data.mjs", "0cebceb7003316c5f8d22a59458ff2ff99a0efa4267fabed8b68505716b9af86"],
  ["scripts/rust-targets.mjs", "3593cfb5e6a762ac730379f9a488281f6a6073d54abb5c2bda1bbf2f99cfb20c"],
  ["scripts/rust-visibility.mjs", "81ad7d17ecfbf39e7f443c2528efda4378955486a5bb013528c0909c5355d357"],
  ["scripts/rustdoc-api.mjs", "0c7221ef4186a88046277862aa4e0dbba13fdd24d1ce326e1ae947ea89a26477"],
  ["scripts/secondary-dependencies.mjs", "1fb452544cd7d38569b7c7cee65527a696a3d367e5591b9b4fba451f11943cd1"],
  ["scripts/secondary-inputs.mjs", "c42d85223ea3c56f1886d8efe5af2499b50c9789ece31acd766abef3bdd3f326"],
  ["scripts/self-compliance.mjs", "9e42ed9505711834795d730edaf781300837744905c7b6b9ce1b52ae4c1288eb"],
  ["scripts/semantic-analysis.mjs", "e4afa49c7907e464e18a55f8eeba971540b06e802c222f3f09501b8c7bb33447"],
  ["scripts/source-complexity.mjs", "cf89f0cf2258359955a863b288e252be94c47f393894703fc0c0d0ab82ecb1f9"],
  ["scripts/tooling-compatibility.mjs", "87543c947d3325bdd967406813771d2df7e4402d6cdcb1fea3d6e1c4d21a6e25"],
  ["scripts/tooling-inputs.mjs", "9cf60c8f1bedd32a4f1789ebc8980f6b07cd03d16dfee87ce09f6c943c76ef78"],
  ["scripts/typescript-api.mjs", "f5dab5ae6857dff6eb77c314e8d86f87a2f257cfa1fac8f55fe27387e7bd695d"],
  ["scripts/typescript-compiler.mjs", "3f00ef1da65160e48213f7fdd88117753d21b01cb74815db6da9bc1983592814"],
  ["scripts/typescript-crypto.mjs", "372aa0f4e02ef73127c7d4aae163ae6a18b616e0cdb4a7a5c1af2d66e42a0812"],
  ["scripts/typescript-entrypoints.mjs", "404565e8191c884b2681e0ec73c10f592342c978b67f474b5beefdda980638b5"],
  ["scripts/typescript-private.mjs", "359db8d5f5e2f1b624337299856644787edef5218c19e0f3d9b65eb129b8d9a7"],
  ["scripts/typescript-usage.mjs", "b89bad52d79b2eb5187f4bd9108001a08f36a1330f8ea44418653da812174062"],
  ["scripts/verification-evidence.mjs", "fe1d9357bd1d91b44f43635508e3bac839966f92c194a50cc11c8e50c7a03725"],
  ["templates/cla.yaml", "7330ffa42b9a514642b4c59755164fe8d612661d4c216590fc24d991f80c045b"],
];
const LOCAL_CHECKER_PATH = "scripts/check_release_readiness.mjs";
const MAX_CORE_BYTES = 262_144;
const MAX_CHECKER_BYTES = 524_288;
const FETCH_TIMEOUT_MILLISECONDS = 30_000;
const repositoryUrl = new URL("../", import.meta.url);
const repositoryRoot = fileURLToPath(repositoryUrl);
const packageUrl = process.env.REALLYME_RELEASE_READINESS_ROOT === undefined
  ? new URL("../.release-readiness/", import.meta.url)
  : pathToFileURL(`${resolve(process.env.REALLYME_RELEASE_READINESS_ROOT)}${sep}`);
const packageCoreUrl = new URL("core.mjs", packageUrl);
const officialRunnerUrl = new URL("scripts/run-consumer-check.mjs", packageUrl);

const fail = (message) => {
  console.error(`pinned release readiness failed: ${message}`);
  process.exit(1);
};

const sha256 = (value) => createHash("sha256").update(value).digest();

const readBoundedRegularFile = (path, maximumBytes, label) => {
  if (!Number.isInteger(constants.O_NOFOLLOW)) {
    fail("this platform cannot enforce no-follow file reads");
  }
  let descriptor;
  try {
    // Nonblocking opens let us reject special files without waiting on a FIFO.
    descriptor = openSync(new URL(path, repositoryUrl),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const status = fstatSync(descriptor);
    if (!status.isFile()) {
      fail(`${label} must be a regular file`);
    }
    if (!Number.isSafeInteger(status.size) || status.size <= 0 || status.size > maximumBytes) {
      fail(`${label} size is outside the accepted boundary`);
    }
    // Keep the validated descriptor and one extra byte to detect growth. A
    // replaced path cannot redirect this read or cause an unbounded allocation.
    const buffer = Buffer.alloc(status.size + 1);
    let totalLength = 0;
    while (totalLength < buffer.length) {
      const bytesRead = readSync(descriptor, buffer, totalLength, buffer.length - totalLength, null);
      if (bytesRead === 0) {
        break;
      }
      totalLength += bytesRead;
      if (totalLength > status.size) {
        fail(`${label} size is outside the accepted boundary`);
      }
    }
    if (totalLength !== status.size) {
      fail(`${label} size is outside the accepted boundary`);
    }
    return buffer.subarray(0, totalLength);
  } finally {
    if (descriptor !== undefined) {
      closeSync(descriptor);
    }
  }
};

const supportedArguments = new Set([
  "--check-pins",
  "--print-commit",
  "--refresh-checker-pin",
  "--verify-upstream",
  "--generated-freshness",
  "--release-packages",
]);
const arguments_ = new Set();
for (const argument of process.argv.slice(2)) {
  if (!supportedArguments.has(argument) || arguments_.has(argument)) {
    fail("unsupported or duplicate argument");
  }
  arguments_.add(argument);
}
if (arguments_.has("--print-commit")) {
  if (arguments_.size !== 1) {
    fail("printing the package commit cannot be combined with checks");
  }
  console.log(RELEASE_READINESS_COMMIT);
  process.exit(0);
}
const refreshCheckerPin = arguments_.has("--refresh-checker-pin");
if (refreshCheckerPin && arguments_.size !== 1) {
  fail("checker pin refresh cannot be combined with checks");
}
if (
  arguments_.has("--check-pins") &&
  (arguments_.has("--generated-freshness") || arguments_.has("--release-packages"))
) {
  fail("pin-only verification cannot be combined with policy modes");
}
// CI must detect stale policy pins, never silently approve changed policy.
if (refreshCheckerPin && process.env.CI !== undefined) {
  fail("checker pin refresh is a local review operation and is forbidden in CI");
}

const expectedDigest = Buffer.from(RELEASE_READINESS_CORE_SHA256, "hex");
if (expectedDigest.length !== 32) {
  fail("configured core digest is invalid");
}
const expectedCheckerDigest = Buffer.from(LOCAL_CHECKER_SHA256, "hex");
if (expectedCheckerDigest.length !== 32) {
  fail("configured local checker digest is invalid");
}

let localCore;
let localChecker;
try {
  localChecker = readBoundedRegularFile(LOCAL_CHECKER_PATH, MAX_CHECKER_BYTES, "local checker");
  localCore = readBoundedRegularFile(packageCoreUrl, MAX_CORE_BYTES, "package core");
  for (const [url, maximum, label, digest] of [
    [officialRunnerUrl, MAX_CORE_BYTES, "package runner", RELEASE_READINESS_RUNNER_SHA256],
    [new URL("package.json", packageUrl), MAX_CORE_BYTES, "package manifest", RELEASE_READINESS_PACKAGE_SHA256],
    ...RELEASE_READINESS_SUPPORT_FILES.map(([path, digest]) => [
      new URL(path, packageUrl), MAX_CORE_BYTES, `package ${path}`, digest,
    ]),
  ]) {
    if (!timingSafeEqual(sha256(readBoundedRegularFile(url, maximum, label)), Buffer.from(digest, "hex"))) {
      fail(`${label} does not match the reviewed upstream pin`);
    }
  }
} catch {
  fail("release readiness inputs are missing or inaccessible");
}
if (!timingSafeEqual(sha256(localCore), expectedDigest)) {
  fail("package core does not match the reviewed upstream pin");
}

// The official runner supplies the canonical core URL. Never import a
// different module just because its path was provided in the environment.
const suppliedCoreUrl = process.env.RELEASE_READINESS_CORE_URL;
if (suppliedCoreUrl !== undefined) {
  const expectedCoreUrl = pathToFileURL(realpathSync(packageCoreUrl)).href;
  if (suppliedCoreUrl !== expectedCoreUrl) {
    fail("supplied core URL does not identify the authenticated package core");
  }
}

if (refreshCheckerPin) {
  try {
    const source = readBoundedRegularFile(import.meta.url, MAX_CHECKER_BYTES, "runner").toString("utf8");
    const declaration = /const LOCAL_CHECKER_SHA256 =\n  "[0-9a-f]{64}";/gu;
    if ([...source.matchAll(declaration)].length !== 1) {
      fail("local checker pin declaration is missing or ambiguous");
    }
    const updated = source.replace(
      declaration,
      `const LOCAL_CHECKER_SHA256 =\n  "${sha256(localChecker).toString("hex")}";`,
    );
    if (updated !== source) {
      // The replacement has the same fixed width; do not truncate the runner
      // or follow a symlink substituted after its contents were validated.
      writeFileSync(new URL(import.meta.url), updated, {
        flag: constants.O_WRONLY | constants.O_NOFOLLOW,
      });
    }
  } catch {
    fail("local checker pin could not be refreshed");
  }
  console.log("local checker pin refreshed; review the checker and pin diff together");
  process.exit(0);
}

if (!timingSafeEqual(sha256(localChecker), expectedCheckerDigest)) {
  fail("local checker does not match the reviewed repository policy pin; after reviewing the policy change, run node scripts/run_pinned_release_readiness.mjs --refresh-checker-pin");
}

const verifyUpstream = async () => {
  let response;
  try {
    response = await fetch(RELEASE_READINESS_CORE_URL, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MILLISECONDS),
    });
  } catch {
    fail("pinned upstream core could not be fetched");
  }
  if (!response.ok || response.body === null) {
    fail("pinned upstream core returned an invalid response");
  }

  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^[1-9][0-9]*$/u.test(contentLength)) {
      fail("pinned upstream core returned an invalid content length");
    }
    const parsedLength = Number.parseInt(contentLength, 10);
    if (!Number.isSafeInteger(parsedLength) || parsedLength <= 0 || parsedLength > MAX_CORE_BYTES) {
      fail("pinned upstream core length is outside the accepted boundary");
    }
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalLength = 0;
  while (true) {
    let result;
    try {
      result = await reader.read();
    } catch {
      fail("pinned upstream core response could not be read");
    }
    if (result.done) {
      break;
    }
    const chunk = result.value;
    if (!(chunk instanceof Uint8Array) || chunk.length > MAX_CORE_BYTES - totalLength) {
      fail("pinned upstream core exceeds the accepted boundary");
    }
    chunks.push(chunk);
    totalLength += chunk.length;
  }
  if (totalLength === 0) {
    fail("pinned upstream core is empty");
  }
  const upstreamCore = Buffer.concat(chunks, totalLength);
  if (!timingSafeEqual(sha256(upstreamCore), expectedDigest)) {
    fail("pinned upstream core digest does not match the reviewed commit");
  }
  if (
    localCore.length !== upstreamCore.length ||
    !timingSafeEqual(localCore, upstreamCore)
  ) {
    fail("package core bytes do not match the pinned upstream core");
  }
};

if (arguments_.has("--verify-upstream")) {
  await verifyUpstream();
}

if (arguments_.has("--check-pins")) {
  console.log("release readiness pins verified");
  process.exit(0);
}

const checkerArguments = [...arguments_].filter((argument) =>
  argument === "--generated-freshness" || argument === "--release-packages",
);
// CI supplies the policy before the official runner starts. For local runs,
// derive the same policy in a temporary directory from the reviewed revision.
const localEnvironment = {};
if (process.env.RELEASE_READINESS_CI_GENERATORS === undefined &&
    process.env.RELEASE_READINESS_GENERATOR_POLICY === undefined &&
    process.env.CI === undefined && existsSync(resolve(repositoryRoot, "buf.gen.yaml"))) {
  const setup = resolve(repositoryRoot, "scripts/setup_codec_generation.sh");
  const setupDigest = sha256(readBoundedRegularFile(setup, MAX_CORE_BYTES, "generator setup"));
  if (setupDigest.toString("hex") !== "70d0d1ea3235e80df375b0d3ad1bc5b8d041661d786c406f71222d34ef1e456c") fail("generator setup pin mismatch");
  const directory = mkdtempSync(resolve(tmpdir(), "codec-tools-"));
  process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
  const policy = spawnSync(setup, ["--local", directory], {
    cwd: repositoryRoot, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  });
  if (policy.status !== 0 || !policy.stdout) fail("could not prepare reviewed generators");
  localEnvironment.RELEASE_READINESS_CI_GENERATORS = policy.stdout;
}
const checker = spawnSync(process.execPath, [fileURLToPath(officialRunnerUrl), ...checkerArguments], {
  cwd: repositoryRoot,
  env: {
    ...process.env,
    ...localEnvironment,
    RELEASE_READINESS_PUBLIC_REPO: process.env.RELEASE_READINESS_PUBLIC_REPO ?? "true",
  },
  stdio: "inherit",
});
if (checker.error !== undefined) {
  fail("official release readiness runner could not be started");
}
if (!Number.isInteger(checker.status)) {
  fail("local release readiness checker ended without a deterministic status");
}
process.exit(checker.status);
