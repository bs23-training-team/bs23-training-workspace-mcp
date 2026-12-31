import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { IdentityModule } from '../identity/identity.module.js';
import { POLICY_LIMITS, resolvePolicyLimits, type PolicyLimits } from './policy.config.js';
import { PolicyController } from './policy.controller.js';
import { DatabasePolicyFileStorage, POLICY_FILE_STORAGE } from './policy-file-storage.js';
import { PolicyService } from './policy.service.js';

// Reads a policy PDF into sections for a PM to review and publish (see README.md).
@Module({
  imports: [
    IdentityModule,
    // Multer keeps the upload in memory and stops reading at the size limit, so an oversize file is never fully buffered.
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        limits: { fileSize: policyLimits(config).maxFileBytes, files: 1, fields: 5, parts: 6 },
      }),
    }),
  ],
  controllers: [PolicyController],
  providers: [
    policyLimitsProvider(),
    { provide: POLICY_FILE_STORAGE, useClass: DatabasePolicyFileStorage },
    PolicyService,
  ],
})
export class PolicyModule {}

function policyLimits(config: ConfigService): PolicyLimits {
  return resolvePolicyLimits((name) => config.get<string>(name));
}

function policyLimitsProvider() {
  return { provide: POLICY_LIMITS, inject: [ConfigService], useFactory: policyLimits };
}
