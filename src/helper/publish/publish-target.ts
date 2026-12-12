import { PackageConfigFile } from "../../definitions/package-config";

export type PublishConfig = NonNullable<PackageConfigFile["publish"]>;

export interface PublishLocation {
  provider: "s3" | "r2";
  // The key prefix in the bucket; manifest.json, dist/ and files/ sit under it.
  s3Path: string;
  // The public URL the client reads that prefix through.
  baseUrl: string;
}

// The sentence saying what the publish block lacks, or null when it can be published with.
export function checkPublishConfig(publishConfig: PublishConfig): string | null {
  const provider = publishConfig.provider || "s3";
  if (!publishConfig.bucketName) return "publish config must contain bucketName";
  if (provider === "s3" && !publishConfig.region) return "publish config must contain region for S3";
  if (provider === "r2") {
    if (!publishConfig.endpoint) return "publish config with provider 'r2' must contain endpoint, e.g. https://<account-id>.r2.cloudflarestorage.com";
    if (!publishConfig.baseUrl) {
      return "publish config with provider 'r2' must contain baseUrl (your public R2 custom domain, e.g. https://pkg.neoradar.app/<path>) - the R2 S3 endpoint is not publicly readable";
    }
  }
  return null;
}

export function publishLocation(publishConfig: PublishConfig, packageId: string): PublishLocation {
  const s3Path = publishConfig.s3Path || packageId;
  return {
    provider: publishConfig.provider || "s3",
    s3Path,
    baseUrl: publishConfig.baseUrl || `https://${publishConfig.bucketName}.s3.${publishConfig.region}.amazonaws.com/${s3Path}`,
  };
}

// Maps the publish block's credential variables onto the ones the AWS SDK reads, and says which chain is used.
export function applyPublishCredentials(publishConfig: PublishConfig, env: NodeJS.ProcessEnv): string {
  if (!publishConfig.envVariableAccessKeyId || !publishConfig.envVariableSecretAccessKey) {
    return "Using default AWS credential chain (~/.aws/credentials, IAM roles, etc.)";
  }
  if (env[publishConfig.envVariableAccessKeyId]) process.env.AWS_ACCESS_KEY_ID = env[publishConfig.envVariableAccessKeyId];
  if (env[publishConfig.envVariableSecretAccessKey]) process.env.AWS_SECRET_ACCESS_KEY = env[publishConfig.envVariableSecretAccessKey];
  return "Using custom environment variables for AWS credentials";
}
