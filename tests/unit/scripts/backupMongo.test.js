const path = require('path');

const { isS3Uri, parseS3Uri, resolveOutputTarget } = require('../../../scripts/backup-mongo');

describe('backup output target resolution', () => {
  test('detects S3 URIs', () => {
    expect(isS3Uri('s3://my-bucket/mongodb')).toBe(true);
    expect(isS3Uri('/mnt/zim-tourism-backups')).toBe(false);
    expect(isS3Uri(undefined)).toBe(false);
  });

  test('parses bucket and prefix', () => {
    expect(parseS3Uri('s3://my-bucket/mongodb')).toEqual({ bucket: 'my-bucket', prefix: 'mongodb' });
    expect(parseS3Uri('s3://my-bucket/mongodb/')).toEqual({ bucket: 'my-bucket', prefix: 'mongodb' });
    expect(parseS3Uri('s3://my-bucket')).toEqual({ bucket: 'my-bucket', prefix: '' });
  });

  test('rejects malformed S3 URIs', () => {
    expect(() => parseS3Uri('s3://')).toThrow('Invalid S3 URI');
    expect(() => parseS3Uri('https://my-bucket/mongodb')).toThrow('Invalid S3 URI');
  });

  test('resolves local output directories', () => {
    expect(resolveOutputTarget('/tmp/backups')).toEqual({ type: 'filesystem', path: path.resolve('/tmp/backups') });
  });

  test('resolves S3 output targets', () => {
    expect(resolveOutputTarget('s3://my-bucket/mongodb/')).toEqual({
      type: 's3',
      bucket: 'my-bucket',
      prefix: 'mongodb',
      destination: 's3://my-bucket/mongodb',
    });
  });
});
