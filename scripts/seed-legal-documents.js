/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const { LegalDocument, User } = require('../src/models');
const legalDocumentService = require('../src/services/legalDocument.service');
const roleService = require('../src/services/role.service');
const { loadLegalSeedDocuments } = require('../src/services/legalSeed.service');
const { LEGAL_DOCUMENT_KINDS } = require('../src/config/legal');

const args = process.argv.slice(2);

const readOption = (name) => {
  const prefix = `${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(name);
  if (index !== -1 && args[index + 1] && !args[index + 1].startsWith('--')) return args[index + 1];
  return null;
};

const dryRun = args.includes('--dry-run');
const publish = args.includes('--publish');
const allowProduction = args.includes('--allow-production');
const actorEmail = readOption('--actor-email');
const kindOption = readOption('--kind');

const selectedKinds = kindOption
  ? kindOption
      .split(',')
      .map((kind) => kind.trim())
      .filter(Boolean)
  : LEGAL_DOCUMENT_KINDS;

const invalidKinds = selectedKinds.filter((kind) => !LEGAL_DOCUMENT_KINDS.includes(kind));
if (invalidKinds.length) {
  console.error(`Unknown legal document kind(s): ${invalidKinds.join(', ')}`);
  process.exit(1);
}
if (publish && !actorEmail) {
  console.error('--publish requires --actor-email to identify the publishing administrator');
  process.exit(1);
}
if (!dryRun && config.env === 'production' && !allowProduction) {
  console.error('Refusing to seed legal documents in production without --allow-production');
  process.exit(1);
}

const resolveActor = async () => {
  if (!actorEmail) return null;
  const user = await User.findOne({ email: actorEmail.trim().toLowerCase() });
  if (!user) {
    throw new Error(`Actor account not found for email: ${actorEmail}`);
  }
  const permissions = await roleService.getUserPermissions(user);
  if (!permissions.has('legal.publish')) {
    throw new Error('Actor account does not have the legal.publish permission');
  }
  return user;
};

const sameDate = (left, right) => new Date(left).getTime() === new Date(right).getTime();

const run = async () => {
  const seeded = loadLegalSeedDocuments().filter((entry) => selectedKinds.includes(entry.kind));
  if (!seeded.length) {
    console.log(`No legal seed documents matched: ${selectedKinds.join(', ')}`);
    return 0;
  }

  if (dryRun) {
    seeded.forEach((entry) => {
      console.log(`[dry-run] ${entry.kind}@${entry.version} from ${entry.file} (${entry.bodyMarkdown.length} chars)`);
    });
    return 0;
  }

  await mongoose.connect(config.mongoose.url);
  let failures = 0;
  try {
    const actor = await resolveActor();
    for (let index = 0; index < seeded.length; index += 1) {
      const entry = seeded[index];
      const label = `${entry.kind}@${entry.version}`;
      // eslint-disable-next-line no-await-in-loop
      const existing = await LegalDocument.findOne({ kind: entry.kind, version: entry.version });
      let document = existing;

      if (!existing) {
        // eslint-disable-next-line no-await-in-loop
        document = await legalDocumentService.createDraft({
          kind: entry.kind,
          version: entry.version,
          effectiveAt: entry.effectiveAt,
          bodyMarkdown: entry.bodyMarkdown,
          actor,
        });
        console.log(`Created draft ${label}`);
      } else if (existing.status === 'draft') {
        const needsUpdate =
          existing.bodyMarkdown !== entry.bodyMarkdown || !sameDate(existing.effectiveAt, entry.effectiveAt);
        if (needsUpdate) {
          // eslint-disable-next-line no-await-in-loop
          document = await legalDocumentService.updateDraft({
            documentId: existing._id,
            updates: { bodyMarkdown: entry.bodyMarkdown, effectiveAt: entry.effectiveAt },
            actor,
          });
          console.log(`Updated draft ${label}`);
        } else {
          console.log(`Draft ${label} already current`);
        }
      } else {
        console.log(`Skipped ${label}: existing version is ${existing.status} and immutable`);
      }

      if (publish) {
        // eslint-disable-next-line no-await-in-loop
        const current = await LegalDocument.findById(document._id);
        if (current.status === 'draft') {
          try {
            // eslint-disable-next-line no-await-in-loop
            await legalDocumentService.publishDocument({ documentId: current._id, actor });
            console.log(`Published ${label}`);
          } catch (error) {
            failures += 1;
            console.error(`Failed to publish ${label}: ${error.message}`);
          }
        } else if (current.status === 'published') {
          console.log(`${label} is already published`);
        } else {
          console.log(`${label} is retired; not republished`);
        }
      }
    }
  } finally {
    await mongoose.disconnect();
  }
  return failures;
};

run()
  .then((failures) => {
    process.exitCode = failures > 0 ? 1 : 0;
  })
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
