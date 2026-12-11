import { CliCredentialsStackSynthesizer } from 'aws-cdk-lib';

/**
 * Usa as permissões da sessão SSO de quem faz o deploy, sem roles de bootstrap do CDK
 * (padrão do projeto de referência). O bucket de assets vem de `deployment-assets.json`.
 */
export function sintetizador(prefixo: string) {
  return new CliCredentialsStackSynthesizer({
    fileAssetsBucketName: `${prefixo}-assets-` + '${AWS::AccountId}-${AWS::Region}',
  });
}
