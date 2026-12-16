import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { sintetizador } from '../lib/sintetizador.js';
import { MODELO, ORIGEM_LOCAL, ViagensStack } from '../lib/viagens-stack.js';

const PAY_TO = '0x6408E204426F0A6512c2eDABe894D1428477c764';

function codigoFalso() {
  const dir = mkdtempSync(join(tmpdir(), 'infra-'));
  writeFileSync(join(dir, 'index.js'), 'exports.handler = async () => ({});');
  return { seller: dir, runtime: dir, chat: dir, reservas: dir };
}

function template(somenteBackend = false) {
  return Template.fromStack(
    new ViagensStack(new App(), 'TesteViagens', {
      prefixo: 'teste-paulo',
      payTo: PAY_TO,
      somenteBackend,
      codigo: codigoFalso(),
      synthesizer: sintetizador('teste-paulo'),
      env: { account: '111111111111', region: 'us-east-1' },
    }),
  );
}

interface Recurso {
  Properties: Record<string, unknown>;
}
interface Declaracao {
  Effect: string;
  Action: string | string[];
  Resource: unknown;
}

function declaracoes(t: Template): Declaracao[] {
  return Object.values(t.findResources('AWS::IAM::Policy') as Record<string, Recurso>).flatMap(
    (p) => (p.Properties.PolicyDocument as { Statement: Declaracao[] }).Statement,
  );
}

describe('ViagensStack', () => {
  const t = template();

  it('cria a carteira do buyer como chave KMS secp256k1 de assinatura, mantida ao destruir', () => {
    t.hasResource('AWS::KMS::Key', {
      Properties: Match.objectLike({ KeySpec: 'ECC_SECG_P256K1', KeyUsage: 'SIGN_VERIFY' }),
      DeletionPolicy: 'Retain',
    });
  });

  it('o agente só assina com a própria chave e só invoca o Haiku 4.5', () => {
    const acoes = declaracoes(t);
    const kmsDecl = acoes.filter((d) => [d.Action].flat().some((a) => a.startsWith('kms:')));
    expect(kmsDecl).toHaveLength(1);
    expect([kmsDecl[0]?.Action].flat().sort()).toEqual(['kms:GetPublicKey', 'kms:Sign']);
    expect(JSON.stringify(kmsDecl[0]?.Resource)).toContain('CarteiraComprador');
    const bedrock = acoes.filter((d) => [d.Action].flat().some((a) => a.startsWith('bedrock:')));
    expect(JSON.stringify(bedrock)).toContain(MODELO);
  });

  it('política de senha do Cognito igual à mostrada no frontend (frontend/src/lib/senha.ts)', () => {
    t.hasResourceProperties('AWS::Cognito::UserPool', {
      Policies: {
        PasswordPolicy: Match.objectLike({
          MinimumLength: 12,
          RequireLowercase: true,
          RequireUppercase: true,
          RequireNumbers: true,
          RequireSymbols: true,
        }),
      },
    });
  });

  it('nenhuma política IAM usa curinga em ação ou recurso', () => {
    for (const d of declaracoes(t)) {
      expect([d.Action].flat().every((a) => !a.includes('*'))).toBe(true);
      expect(d.Resource).not.toBe('*');
    }
  });

  it('runtime do AgentCore em ZIP NODE_22 com seller, rede e carteira configurados', () => {
    t.hasResourceProperties('AWS::BedrockAgentCore::Runtime', {
      AgentRuntimeArtifact: {
        CodeConfiguration: Match.objectLike({ Runtime: 'NODE_22', EntryPoint: ['index.js'] }),
      },
      EnvironmentVariables: Match.objectLike({
        MODEL_ID: `us.${MODELO}`,
        SELLER_PAY_TO: PAY_TO,
        KMS_KEY_ID: Match.anyValue(),
        SELLER_URL: Match.anyValue(),
      }),
    });
  });

  it('teto por tarefa no DynamoDB, só com leitura e escrita pontual pelo agente', () => {
    t.hasResourceProperties('AWS::DynamoDB::GlobalTable', {
      KeySchema: [
        { AttributeName: 'userId', KeyType: 'HASH' },
        { AttributeName: 'tarefaId', KeyType: 'RANGE' },
      ],
      TimeToLiveSpecification: { AttributeName: 'expiraEm', Enabled: true },
    });
    const dynamo = declaracoes(t).filter((d) =>
      [d.Action].flat().some((a) => a.startsWith('dynamodb:')),
    );
    // Agente (fixa teto e gasta) e Lambda de reservas (só lê e anexa a reserva); nada de Scan/Delete.
    expect(dynamo.map((d) => [d.Action].flat().sort())).toEqual(
      expect.arrayContaining([
        ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query', 'dynamodb:UpdateItem'],
        ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
      ]),
    );
    expect(dynamo).toHaveLength(2);
    t.hasResourceProperties('AWS::BedrockAgentCore::Runtime', {
      EnvironmentVariables: Match.objectLike({ TAREFAS_TABLE: Match.anyValue() }),
    });
  });

  it('Lambdas em Node.js 22 ARM64 e seller apontando para a Base Sepolia', () => {
    const funcoes = Object.values(
      t.findResources('AWS::Lambda::Function') as Record<string, Recurso>,
    );
    expect(funcoes.length).toBeGreaterThanOrEqual(2);
    for (const f of funcoes) {
      expect(f.Properties.Runtime).toBe('nodejs22.x');
      expect(f.Properties.Architectures).toEqual(['arm64']);
    }
    t.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: Match.objectLike({ PAY_TO_ADDRESS: PAY_TO, X402_NETWORK: 'eip155:84532' }),
      },
    });
  });

  it('chat e reservas exigem Cognito; seller é público mas só aceita GET', () => {
    const metodos = Object.values(
      t.findResources('AWS::ApiGateway::Method') as Record<string, Recurso>,
    );
    const post = metodos.filter((m) => m.Properties.HttpMethod === 'POST');
    expect(post).toHaveLength(4); // /chat, /reservas, /reservas/cancelar e /fundos
    for (const m of post) expect(m.Properties.AuthorizationType).toBe('COGNITO_USER_POOLS');
    for (const m of metodos.filter((x) => x.Properties.AuthorizationType === 'NONE')) {
      expect(['GET', 'OPTIONS']).toContain(m.Properties.HttpMethod);
    }
    t.hasResourceProperties('AWS::Cognito::UserPool', {
      AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
    });
  });

  it('frontend privado com OAC e HTTPS', () => {
    t.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    t.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
  });

  it('com --cloudfront oai usa OAI (bucket continua privado) e aceita CloudFront e a interface local', () => {
    const o = Template.fromStack(
      new ViagensStack(new App(), 'Oai', {
        prefixo: 'teste-paulo',
        payTo: PAY_TO,
        acessoCloudFront: 'oai',
        codigo: codigoFalso(),
        synthesizer: sintetizador('teste-paulo'),
        env: { account: '111111111111', region: 'us-east-1' },
      }),
    );
    o.resourceCountIs('AWS::CloudFront::OriginAccessControl', 0);
    o.resourceCountIs('AWS::CloudFront::CloudFrontOriginAccessIdentity', 1);
    o.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: Match.objectLike({ RestrictPublicBuckets: true }),
    });
    o.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: Match.objectLike({
          FRONTEND_ORIGIN: {
            'Fn::Join': ['', Match.arrayWith([Match.stringLikeRegexp('127\\.0\\.0\\.1:4173$')])],
          },
        }),
      },
    });
  });

  it('modo só backend não cria S3/CloudFront e libera CORS só para a interface local', () => {
    const b = template(true);
    b.resourceCountIs('AWS::CloudFront::Distribution', 0);
    b.resourceCountIs('AWS::S3::Bucket', 0);
    b.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ FRONTEND_ORIGIN: ORIGEM_LOCAL }) },
    });
  });

  it('reaproveita uma chave KMS existente sem criar outra', () => {
    const r = Template.fromStack(
      new ViagensStack(new App(), 'Reuso', {
        prefixo: 'teste-paulo',
        payTo: PAY_TO,
        carteiraKmsKeyId: '1234abcd-12ab-34cd-56ef-1234567890ab',
        codigo: codigoFalso(),
        env: { account: '111111111111', region: 'us-east-1' },
      }),
    );
    r.resourceCountIs('AWS::KMS::Key', 0);
    expect(JSON.stringify(r.toJSON())).toContain('key/1234abcd-12ab-34cd-56ef-1234567890ab');
  });

  it('com chave de gas o seller vira facilitador e só assina com ela', () => {
    const g = Template.fromStack(
      new ViagensStack(new App(), 'Gas', {
        prefixo: 'teste-paulo',
        payTo: PAY_TO,
        gasKmsKeyId: 'aaaabbbb-12ab-34cd-56ef-1234567890ab',
        codigo: codigoFalso(),
        env: { account: '111111111111', region: 'us-east-1' },
      }),
    );
    g.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: Match.objectLike({
          FACILITATOR_KMS_KEY_ID: 'aaaabbbb-12ab-34cd-56ef-1234567890ab',
        }),
      },
    });
    expect(JSON.stringify(declaracoes(g))).toContain('key/aaaabbbb-12ab-34cd-56ef-1234567890ab');
  });

  it('recusa carteira inválida', () => {
    expect(
      () =>
        new ViagensStack(new App(), 'X', {
          prefixo: 'teste-paulo',
          payTo: '0x123',
          codigo: codigoFalso(),
        }),
    ).toThrow('payTo');
  });

  it('POST /reservas exige Cognito e a Lambda só lê e atualiza a tabela de tarefas', () => {
    t.hasResourceProperties('AWS::ApiGateway::Method', {
      HttpMethod: 'POST',
      AuthorizationType: 'COGNITO_USER_POOLS',
      ResourceId: Match.objectLike({ Ref: Match.stringLikeRegexp('Apireservas') }),
    });
    t.hasResourceProperties('AWS::ApiGateway::Method', {
      HttpMethod: 'POST',
      AuthorizationType: 'COGNITO_USER_POOLS',
      ResourceId: Match.objectLike({ Ref: Match.stringLikeRegexp('Apireservascancelar') }),
    });
    t.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({ Action: ['dynamodb:GetItem', 'dynamodb:UpdateItem'] }),
        ]),
      },
      Roles: [Match.objectLike({ Ref: Match.stringLikeRegexp('ReservasRole') })],
    });
  });
});
