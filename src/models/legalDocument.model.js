const mongoose = require('mongoose');
const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');
const {
  LEGAL_DOCUMENT_KINDS,
  LEGAL_DOCUMENT_STATUSES,
  LEGAL_DOCUMENT_BODY_MAX_LENGTH,
  LEGAL_DOCUMENT_VERSION_MAX_LENGTH,
} = require('../config/legal');

const IMMUTABLE_FIELDS = [
  'kind',
  'version',
  'effectiveAt',
  'bodyMarkdown',
  'data',
  'checksum',
  'publishedAt',
  'publishedBy',
];
const RETIREMENT_FIELDS = ['status', 'retiredAt', 'retiredBy', 'updatedBy'];

const immutabilityError = () => {
  const error = new Error('Published legal documents are immutable; publish a new version instead');
  error.code = 'LEGAL_DOCUMENT_IMMUTABLE';
  return error;
};

const legalDocumentSchema = new Schema(
  {
    kind: { type: String, enum: LEGAL_DOCUMENT_KINDS, required: true, index: true },
    version: { type: String, required: true, trim: true, maxlength: LEGAL_DOCUMENT_VERSION_MAX_LENGTH },
    effectiveAt: { type: Date, required: true },
    publishedAt: { type: Date, default: null },
    status: { type: String, enum: LEGAL_DOCUMENT_STATUSES, default: 'draft', index: true },
    bodyMarkdown: { type: String, required: true, maxlength: LEGAL_DOCUMENT_BODY_MAX_LENGTH },
    data: { type: Schema.Types.Mixed, default: null },
    checksum: {
      type: String,
      default: null,
      validate: {
        validator(value) {
          return value === null || value === undefined || /^[a-f0-9]{64}$/.test(value);
        },
        message: 'checksum must be a lowercase SHA-256 hex digest',
      },
    },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    retiredAt: { type: Date, default: null },
    retiredBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

legalDocumentSchema.plugin(toJSON);
legalDocumentSchema.plugin(paginate);

legalDocumentSchema.index({ kind: 1, version: 1 }, { unique: true });
legalDocumentSchema.index(
  { kind: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'published' },
    name: 'legal_document_one_published',
  }
);
legalDocumentSchema.index({ kind: 1, status: 1, effectiveAt: -1 });

// Published versions are immutable. Drafts may be edited freely; a published
// version may only transition to retired, and retired versions never change.
legalDocumentSchema.pre('save', async function () {
  if (this.isNew) return;
  const query = this.constructor.findOne({ _id: this._id }).select('status').lean();
  const session = typeof this.$session === 'function' ? this.$session() : null;
  if (session) query.session(session);
  const prior = await query;
  if (!prior) return;

  const immutableChanged = IMMUTABLE_FIELDS.some((field) => this.isModified(field));
  if (prior.status === 'draft') {
    if (this.status === 'draft' || this.status === 'published') return;
    throw immutabilityError();
  }
  if (prior.status === 'published') {
    if (this.status === 'retired' && !immutableChanged) return;
    throw immutabilityError();
  }
  if (prior.status === 'retired') {
    const changed = [...IMMUTABLE_FIELDS, ...RETIREMENT_FIELDS].some((field) => this.isModified(field));
    if (!changed) return;
    throw immutabilityError();
  }
});

const LegalDocument = mongoose.model('LegalDocument', legalDocumentSchema);
module.exports = LegalDocument;
