/**
 * Stack única do agente de viagens com x402, no padrão do projeto de referência:
 * Cognito + API REST (chat) → Lambda de chat com streaming → AgentCore Runtime (ZIP NODE_22)
 * → seller x402 em Lambda atrás de uma API pública. Carteira do buyer = chave KMS secp256k1.
 * Frontend privado em S3 + CloudFront (OAC). Nenhuma permissão IAM usa `*` como recurso de ação.
 */
import { CfnOutput, Duration, RemovalPolicy, Stack, Tags, type StackProps } from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import { CfnRuntime } from 'aws-cdk-lib/aws-bedrockagentcore';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Asset } from 'aws-cdk-lib/aws-s3-assets';
import type { Construct } from 'constructs';

export const REDE = 'eip155:84532';
export const FACILITADOR = 'https://x402.org/facilitator';
export const MODELO = 'anthropic.claude-haiku-4-5-20251001-v1:0';
export const ORIGEM_LOCAL = 'http://127.0.0.1:4173';

export interface CodigoDasFuncoes {
  /** Pasta com o index.js do seller (seller/build/lambda). */
  seller: string;
  /** Pasta com o index.js do runtime do AgentCore (agent/build/runtime). */
  runtime: string;
  /** Pasta com o index.js da Lambda de chat (agent/build/chat). */
  chat: string;
  /** Pasta com o index.js da Lambda de reservas simuladas (seller/build/reservas). */
  reservas: string;
}

export interface ViagensStackProps extends StackProps {
  prefixo: string;
  /** Carteira que recebe os pagamentos do seller (endereço público). */
  payTo: string;
  /** Só backend: sem S3/CloudFront; CORS liberado apenas para a interface local. */
  somenteBackend?: boolean;
  /**
   * Como o CloudFront lê o bucket privado: OAC (padrão, recomendado) ou OAI (legado), para contas
   * cuja SCP nega `cloudfront:CreateOriginAccessControl`. Nos dois casos o bucket continua privado.
   */
  acessoCloudFront?: 'oac' | 'oai';
  /** Id de uma chave KMS secp256k1 já criada (ex.: a da primeira compra). Sem ele, a stack cria uma. */
  carteiraKmsKeyId?: string;
  /** Id da chave KMS da carteira de gas: com ela o seller é o próprio facilitador. */
  gasKmsKeyId?: string;
  codigo: CodigoDasFuncoes;
}

export class ViagensStack extends Stack {
  constructor(scope: Construct, id: string, props: ViagensStackProps) {
    super(scope, id, props);
    const { prefixo, payTo, codigo } = props;
    if (!/^0x[0-9a-fA-F]{40}$/.test(payTo)) throw new Error('payTo deve ser um endereço EVM.');
    Tags.of(this).add('Project', 'agente-viagens-x402');
    Tags.of(this).add('Owner', prefixo);

    // Frontend privado (S3 + CloudFront com OAC), como pede o enunciado.
    let origemFrontend = ORIGEM_LOCAL;
    // Origens aceitas no CORS: o CloudFront (modo full) e sempre a interface local, plano B da demo.
    let origensFrontend = [ORIGEM_LOCAL];
    if (!props.somenteBackend) {
      const bucket = new s3.Bucket(this, 'FrontendBucket', {
        bucketName: `${prefixo}-viagens-${this.account}-${this.region}`,
        blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
        objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
        encryption: s3.BucketEncryption.S3_MANAGED,
        enforceSSL: true,
        removalPolicy: RemovalPolicy.DESTROY,
      });
      const distribuicao = new cloudfront.Distribution(this, 'FrontendDistribution', {
        comment: `${prefixo} - viagens x402`,
        defaultRootObject: 'index.html',
        priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
        defaultBehavior: {
          origin:
            props.acessoCloudFront === 'oai'
              ? origins.S3BucketOrigin.withOriginAccessIdentity(bucket)
              : origins.S3BucketOrigin.withOriginAccessControl(bucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
          compress: true,
        },
      });
      origemFrontend = `https://${distribuicao.distributionDomainName}`;
      origensFrontend = [origemFrontend, ORIGEM_LOCAL];
      new CfnOutput(this, 'FrontendBucketName', { value: bucket.bucketName });
      new CfnOutput(this, 'DistributionId', { value: distribuicao.distributionId });
    }

    // Carteira do buyer: a chave privada nunca sai da KMS. Mantida ao destruir a stack,
    // porque o endereço guarda o USDC de teste.
    if (props.carteiraKmsKeyId && !/^[0-9a-f-]{36}$/.test(props.carteiraKmsKeyId)) {
      throw new Error('carteiraKmsKeyId deve ser o id (UUID) da chave KMS.');
    }
    const carteira = props.carteiraKmsKeyId
      ? kms.Key.fromKeyArn(
          this,
          'CarteiraComprador',
          this.formatArn({ service: 'kms', resource: 'key', resourceName: props.carteiraKmsKeyId }),
        )
      : new kms.Key(this, 'CarteiraComprador', {
          alias: `alias/${prefixo}-x402-comprador`,
          description: 'Carteira do agente (buyer x402) na Base Sepolia',
          keySpec: kms.KeySpec.ECC_SECG_P256K1,
          keyUsage: kms.KeyUsage.SIGN_VERIFY,
          removalPolicy: RemovalPolicy.RETAIN,
        });

    if (props.gasKmsKeyId && !/^[0-9a-f-]{36}$/.test(props.gasKmsKeyId)) {
      throw new Error('gasKmsKeyId deve ser o id (UUID) da chave KMS.');
    }
    const gasKeyArn = props.gasKmsKeyId
      ? this.formatArn({ service: 'kms', resource: 'key', resourceName: props.gasKmsKeyId })
      : undefined;

    // Seller x402: API pública (o pagamento é a autorização), com limite de requisições.
    const sellerLogs = this.logGroup(`${prefixo}-viagens-seller`);
    const roleSeller = this.roleLambda('SellerRole', sellerLogs);
    if (gasKeyArn) {
      roleSeller.addToPolicy(
        new iam.PolicyStatement({
          actions: ['kms:GetPublicKey', 'kms:Sign'],
          resources: [gasKeyArn],
        }),
      );
    }
    const seller = new lambda.Function(this, 'SellerFunction', {
      functionName: `${prefixo}-viagens-seller`,
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(codigo.seller),
      role: roleSeller,
      logGroup: sellerLogs,
      timeout: Duration.seconds(30),
      memorySize: 256,
      environment: {
        PAY_TO_ADDRESS: payTo,
        X402_NETWORK: REDE,
        FACILITATOR_URL: FACILITADOR,
        ASSETS_URL: props.somenteBackend ? '' : origemFrontend,
        ...(props.gasKmsKeyId ? { FACILITATOR_KMS_KEY_ID: props.gasKmsKeyId } : {}),
      },
    });
    const sellerApi = new apigateway.RestApi(this, 'SellerApi', {
      restApiName: `${prefixo}-viagens-seller`,
      endpointTypes: [apigateway.EndpointType.REGIONAL],
      cloudWatchRole: false,
      deployOptions: {
        stageName: 'v1',
        throttlingRateLimit: 10,
        throttlingBurstLimit: 20,
        loggingLevel: apigateway.MethodLoggingLevel.OFF,
        dataTraceEnabled: false,
      },
    });
    const integracaoSeller = new apigateway.LambdaIntegration(seller, {
      proxy: true,
      allowTestInvoke: false,
    });
    sellerApi.root.addMethod('GET', integracaoSeller);
    sellerApi.root.addResource('{proxy+}').addMethod('GET', integracaoSeller);
    const sellerUrl = `https://${sellerApi.restApiId}.execute-api.${this.region}.${this.urlSuffix}/v1`;

    // Teto por tarefa: saldo atravessa mensagens; reservas são escritas condicionais.
    const tarefas = new dynamodb.TableV2(this, 'TarefasTable', {
      tableName: `${prefixo}-viagens-tarefas`,
      partitionKey: { name: 'userId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'tarefaId', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      timeToLiveAttribute: 'expiraEm',
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Agente no AgentCore Runtime (ZIP NODE_22, sem Docker/ECR).
    const nomeRuntime = `${prefixo.replaceAll('-', '_')}_viagens`;
    const codigoRuntime = new Asset(this, 'AgentCode', { path: codigo.runtime });
    const roleAgente = new iam.Role(this, 'AgentRole', {
      assumedBy: new iam.ServicePrincipal('bedrock-agentcore.amazonaws.com', {
        conditions: {
          StringEquals: { 'aws:SourceAccount': this.account },
          ArnLike: {
            'aws:SourceArn': `arn:${this.partition}:bedrock-agentcore:${this.region}:${this.account}:*`,
          },
        },
      }),
    });
    roleAgente.addToPolicy(
      new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel'],
        resources: [
          `arn:${this.partition}:bedrock:${this.region}:${this.account}:inference-profile/us.${MODELO}`,
          ...['us-east-1', 'us-east-2', 'us-west-2'].map(
            (r) => `arn:${this.partition}:bedrock:${r}::foundation-model/${MODELO}`,
          ),
        ],
      }),
    );
    roleAgente.addToPolicy(
      new iam.PolicyStatement({
        actions: ['kms:GetPublicKey', 'kms:Sign'],
        resources: [carteira.keyArn],
      }),
    );
    roleAgente.addToPolicy(
      new iam.PolicyStatement({
        // Query: só as tarefas do próprio usuário (userId), para passar fundos não usados à tarefa nova.
        actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:Query'],
        resources: [tarefas.tableArn],
      }),
    );
    roleAgente.addToPolicy(
      new iam.PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [`${codigoRuntime.bucket.bucketArn}/${codigoRuntime.s3ObjectKey}`],
      }),
    );
    roleAgente.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'logs:CreateLogGroup',
          'logs:DescribeLogStreams',
          'logs:CreateLogStream',
          'logs:PutLogEvents',
        ],
        resources: [
          `arn:${this.partition}:logs:${this.region}:${this.account}:log-group:/aws/bedrock-agentcore/runtimes/${nomeRuntime}-*`,
        ],
      }),
    );
    const runtime = new CfnRuntime(this, 'AgentRuntime', {
      agentRuntimeName: nomeRuntime,
      roleArn: roleAgente.roleArn,
      agentRuntimeArtifact: {
        codeConfiguration: {
          code: { s3: { bucket: codigoRuntime.s3BucketName, prefix: codigoRuntime.s3ObjectKey } },
          entryPoint: ['index.js'],
          runtime: 'NODE_22',
        },
      },
      networkConfiguration: { networkMode: 'PUBLIC' },
      protocolConfiguration: 'HTTP',
      lifecycleConfiguration: { idleRuntimeSessionTimeout: 60, maxLifetime: 900 },
      environmentVariables: {
        MODEL_ID: `us.${MODELO}`,
        TETO_PADRAO_USDC: '0.30',
        KMS_KEY_ID: carteira.keyId,
        SELLER_URL: sellerUrl,
        SELLER_PAY_TO: payTo,
        TAREFAS_TABLE: tarefas.tableName,
      },
    });
    runtime.node.addDependency(roleAgente);

    // Lambda de chat: valida o Cognito e repassa ao runtime em streaming.
    const chatLogs = this.logGroup(`${prefixo}-viagens-chat`);
    const roleChat = this.roleLambda('ChatRole', chatLogs);
    roleChat.addToPolicy(
      new iam.PolicyStatement({
        actions: ['bedrock-agentcore:InvokeAgentRuntime'],
        resources: [
          runtime.attrAgentRuntimeArn,
          `${runtime.attrAgentRuntimeArn}/runtime-endpoint/DEFAULT`,
        ],
      }),
    );
    const chat = new lambda.Function(this, 'ChatFunction', {
      functionName: `${prefixo}-viagens-chat`,
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(codigo.chat),
      role: roleChat,
      logGroup: chatLogs,
      timeout: Duration.seconds(120),
      memorySize: 256,
      environment: {
        FRONTEND_ORIGIN: origensFrontend.join(','),
        AGENT_RUNTIME_ARN: runtime.attrAgentRuntimeArn,
      },
    });

    // Reserva simulada: só pelo botão da interface (token Cognito), sobre a tarefa do próprio usuário.
    const reservasLogs = this.logGroup(`${prefixo}-viagens-reservas`);
    const roleReservas = this.roleLambda('ReservasRole', reservasLogs);
    roleReservas.addToPolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
        resources: [tarefas.tableArn],
      }),
    );
    const reservas = new lambda.Function(this, 'ReservasFunction', {
      functionName: `${prefixo}-viagens-reservas`,
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(codigo.reservas),
      role: roleReservas,
      logGroup: reservasLogs,
      timeout: Duration.seconds(10),
      memorySize: 256,
      environment: { FRONTEND_ORIGIN: origensFrontend.join(','), TAREFAS_TABLE: tarefas.tableName },
    });

    // Cognito só por convite (sem auto-cadastro).
    const pool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: `${prefixo}-viagens`,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: true } },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
        tempPasswordValidity: Duration.days(3),
      },
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const cliente = pool.addClient('WebClient', {
      userPoolClientName: `${prefixo}-web`,
      generateSecret: false,
      authFlows: { userSrp: true },
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      accessTokenValidity: Duration.minutes(15),
      idTokenValidity: Duration.minutes(15),
      refreshTokenValidity: Duration.days(1),
    });

    const api = new apigateway.RestApi(this, 'Api', {
      restApiName: `${prefixo}-viagens`,
      endpointTypes: [apigateway.EndpointType.REGIONAL],
      cloudWatchRole: false,
      deployOptions: {
        stageName: 'v1',
        throttlingRateLimit: 5,
        throttlingBurstLimit: 10,
        loggingLevel: apigateway.MethodLoggingLevel.OFF,
        dataTraceEnabled: false,
      },
      defaultCorsPreflightOptions: {
        allowOrigins: origensFrontend,
        allowMethods: ['POST', 'OPTIONS'],
        allowHeaders: ['Authorization', 'Content-Type'],
        maxAge: Duration.minutes(10),
      },
    });
    const autorizador = new apigateway.CognitoUserPoolsAuthorizer(this, 'CognitoAuthorizer', {
      cognitoUserPools: [pool],
      identitySource: 'method.request.header.Authorization',
      resultsCacheTtl: Duration.seconds(0),
    });
    const metodoChat = api.root
      .addResource('chat')
      .addMethod(
        'POST',
        new apigateway.LambdaIntegration(chat, { proxy: true, allowTestInvoke: false }),
        {
          authorizationType: apigateway.AuthorizationType.COGNITO,
          authorizer: autorizador,
        },
      );
    // Response streaming do API Gateway até a Lambda (eventos NDJSON chegam aos poucos).
    const cfnChat = metodoChat.node.defaultChild as apigateway.CfnMethod;
    cfnChat.addPropertyOverride('Integration.ResponseTransferMode', 'STREAM');
    cfnChat.addPropertyOverride(
      'Integration.Uri',
      `arn:${this.partition}:apigateway:${this.region}:lambda:path/2021-11-15/functions/${chat.functionArn}/response-streaming-invocations`,
    );
    // POST /reservas, /reservas/cancelar e /fundos: mesma Lambda, só com token Cognito (dono = sub).
    const integracaoReservas = new apigateway.LambdaIntegration(reservas, {
      proxy: true,
      allowTestInvoke: false,
    });
    const recursoReservas = api.root.addResource('reservas');
    for (const recurso of [
      recursoReservas,
      recursoReservas.addResource('cancelar'),
      api.root.addResource('fundos'),
    ]) {
      recurso.addMethod('POST', integracaoReservas, {
        authorizationType: apigateway.AuthorizationType.COGNITO,
        authorizer: autorizador,
      });
    }
    for (const [nome, tipo] of [
      ['Unauthorized', apigateway.ResponseType.UNAUTHORIZED],
      ['ClientError', apigateway.ResponseType.DEFAULT_4XX],
      ['ServerError', apigateway.ResponseType.DEFAULT_5XX],
    ] as const) {
      api.addGatewayResponse(nome, {
        type: tipo,
        ...(nome === 'Unauthorized' ? { statusCode: '401' } : {}),
        responseHeaders: {
          'Access-Control-Allow-Origin': `'${origemFrontend}'`,
          'Access-Control-Allow-Headers': "'Authorization,Content-Type'",
          'Access-Control-Allow-Methods': "'POST,OPTIONS'",
        },
      });
    }

    new CfnOutput(this, 'FrontendUrl', { value: origemFrontend });
    new CfnOutput(this, 'ApiUrl', { value: api.url });
    new CfnOutput(this, 'SellerUrl', { value: sellerUrl });
    new CfnOutput(this, 'UserPoolId', { value: pool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: cliente.userPoolClientId });
    new CfnOutput(this, 'CarteiraKmsKeyId', { value: carteira.keyId });
    new CfnOutput(this, 'AgentRuntimeArn', { value: runtime.attrAgentRuntimeArn });
    new CfnOutput(this, 'Region', { value: this.region });
  }

  private logGroup(funcao: string) {
    return new logs.LogGroup(this, `${funcao.split('-').at(-1) ?? funcao}Logs`, {
      logGroupName: `/aws/lambda/${funcao}`,
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });
  }

  private roleLambda(id: string, logGroup: logs.LogGroup) {
    const role = new iam.Role(this, id, {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
        resources: [logGroup.logGroupArn],
      }),
    );
    return role;
  }
}
