#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { loadConfig } from '../lib/config';
import { StagingStack } from '../lib/staging-stack';

const app = new cdk.App();
const config = loadConfig(app);

new StagingStack(app, `${config.appName}-${config.environmentName}`, {
  env: { account: config.account, region: config.region },
  description: 'zim-tourism AWS staging environment (ECS Fargate, ADR 0001 topology)',
  config,
  tags: {
    Project: config.appName,
    Environment: config.environmentName,
    ManagedBy: 'aws-cdk',
  },
});

app.synth();
