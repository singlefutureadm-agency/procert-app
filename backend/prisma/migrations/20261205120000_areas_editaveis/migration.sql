-- AlterTable
ALTER TABLE "micro_etapas_certificacao" ADD COLUMN     "area_id" INTEGER;

-- AlterTable
ALTER TABLE "modelos_etapa" ADD COLUMN     "area_id" INTEGER;

-- AlterTable
ALTER TABLE "modelos_micro_etapa" ADD COLUMN     "area_id" INTEGER;

-- CreateTable
CREATE TABLE "areas" (
    "id" SERIAL NOT NULL,
    "nome" VARCHAR(80) NOT NULL,
    "cliente" BOOLEAN NOT NULL DEFAULT false,
    "status" "StatusRegistro" NOT NULL DEFAULT 'ATIVO',
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "funcionarios_areas" (
    "funcionario_id" INTEGER NOT NULL,
    "area_id" INTEGER NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "funcionarios_areas_pkey" PRIMARY KEY ("funcionario_id","area_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "areas_nome_key" ON "areas"("nome");

-- CreateIndex
CREATE INDEX "funcionarios_areas_area_id_idx" ON "funcionarios_areas"("area_id");

-- AddForeignKey
ALTER TABLE "funcionarios_areas" ADD CONSTRAINT "funcionarios_areas_funcionario_id_fkey" FOREIGN KEY ("funcionario_id") REFERENCES "funcionarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "funcionarios_areas" ADD CONSTRAINT "funcionarios_areas_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "areas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modelos_etapa" ADD CONSTRAINT "modelos_etapa_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modelos_micro_etapa" ADD CONSTRAINT "modelos_micro_etapa_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "micro_etapas_certificacao" ADD CONSTRAINT "micro_etapas_certificacao_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------- dados
-- As cinco áreas do enum PapelFuncional viram as primeiras linhas da tabela,
-- com os mesmos rótulos que a tela exibia. "Cliente" é a única com significado
-- fixo (cliente = true): não recebe funcionário e não se exclui.
INSERT INTO "areas" ("nome", "cliente", "atualizado_em") VALUES
  ('Cliente',   true,  CURRENT_TIMESTAMP),
  ('Técnico',   false, CURRENT_TIMESTAMP),
  ('Qualidade', false, CURRENT_TIMESTAMP),
  ('Auditor',   false, CURRENT_TIMESTAMP),
  ('Diretoria', false, CURRENT_TIMESTAMP)
ON CONFLICT ("nome") DO NOTHING;

-- Preenche area_id a partir do enum, nas três tabelas. As colunas
-- papel_responsavel ficam (ver o comentário do enum no schema): o rollback
-- automático do deploy volta o código, não o schema.
UPDATE "modelos_etapa" t SET "area_id" = a."id"
FROM "areas" a
WHERE t."papel_responsavel" IS NOT NULL
  AND a."nome" = CASE t."papel_responsavel"::text
    WHEN 'CLIENTE' THEN 'Cliente' WHEN 'TECNICO' THEN 'Técnico'
    WHEN 'QUALIDADE' THEN 'Qualidade' WHEN 'AUDITOR' THEN 'Auditor'
    WHEN 'DIRETORIA' THEN 'Diretoria' END;

UPDATE "modelos_micro_etapa" t SET "area_id" = a."id"
FROM "areas" a
WHERE t."papel_responsavel" IS NOT NULL
  AND a."nome" = CASE t."papel_responsavel"::text
    WHEN 'CLIENTE' THEN 'Cliente' WHEN 'TECNICO' THEN 'Técnico'
    WHEN 'QUALIDADE' THEN 'Qualidade' WHEN 'AUDITOR' THEN 'Auditor'
    WHEN 'DIRETORIA' THEN 'Diretoria' END;

UPDATE "micro_etapas_certificacao" t SET "area_id" = a."id"
FROM "areas" a
WHERE t."papel_responsavel" IS NOT NULL
  AND a."nome" = CASE t."papel_responsavel"::text
    WHEN 'CLIENTE' THEN 'Cliente' WHEN 'TECNICO' THEN 'Técnico'
    WHEN 'QUALIDADE' THEN 'Qualidade' WHEN 'AUDITOR' THEN 'Auditor'
    WHEN 'DIRETORIA' THEN 'Diretoria' END;
