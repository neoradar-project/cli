"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkPublishConfig = checkPublishConfig;
exports.publishLocation = publishLocation;
exports.applyPublishCredentials = applyPublishCredentials;
// The sentence saying what the publish block lacks, or null when it can be published with.
function checkPublishConfig(publishConfig) {
    const provider = publishConfig.provider || "s3";
    if (!publishConfig.bucketName)
        return "publish config must contain bucketName";
    if (provider === "s3" && !publishConfig.region)
        return "publish config must contain region for S3";
    if (provider === "r2") {
        if (!publishConfig.endpoint)
            return "publish config with provider 'r2' must contain endpoint, e.g. https://<account-id>.r2.cloudflarestorage.com";
        if (!publishConfig.baseUrl) {
            return "publish config with provider 'r2' must contain baseUrl (your public R2 custom domain, e.g. https://pkg.neoradar.app/<path>) - the R2 S3 endpoint is not publicly readable";
        }
    }
    return null;
}
function publishLocation(publishConfig, packageId) {
    const s3Path = publishConfig.s3Path || packageId;
    return {
        provider: publishConfig.provider || "s3",
        s3Path,
        baseUrl: publishConfig.baseUrl || `https://${publishConfig.bucketName}.s3.${publishConfig.region}.amazonaws.com/${s3Path}`,
    };
}
// Maps the publish block's credential variables onto the ones the AWS SDK reads, and says which chain is used.
function applyPublishCredentials(publishConfig, env) {
    if (!publishConfig.envVariableAccessKeyId || !publishConfig.envVariableSecretAccessKey) {
        return "Using default AWS credential chain (~/.aws/credentials, IAM roles, etc.)";
    }
    if (env[publishConfig.envVariableAccessKeyId])
        process.env.AWS_ACCESS_KEY_ID = env[publishConfig.envVariableAccessKeyId];
    if (env[publishConfig.envVariableSecretAccessKey])
        process.env.AWS_SECRET_ACCESS_KEY = env[publishConfig.envVariableSecretAccessKey];
    return "Using custom environment variables for AWS credentials";
}
//# sourceMappingURL=publish-target.js.map