-- Sincroniza area_id <-> papel_responsavel enquanto a coluna legada existir.
--
-- O expand-contract de 20261205120000_areas_editaveis manteve
-- papel_responsavel para o rollback do CD (que volta o código, não o schema),
-- mas o código novo só grava area_id. Sem isto:
--   * rollback: o código antigo mostraria sem área tudo o que foi criado depois;
--   * o código antigo grava só o enum, e ao subir de novo essas linhas ficariam
--     com area_id nulo (o backfill da migration não roda outra vez).
-- O trigger cobre os dois sentidos em todos os caminhos de escrita, inclusive
-- os que o código antigo tem e o novo não conhece. Sai junto com as colunas,
-- na migration de contract.
--
-- O mapa é por NOME, o mesmo da migration que criou as cinco áreas: área nova
-- (ou renomeada) não tem equivalente no enum e grava papel_responsavel nulo.

CREATE OR REPLACE FUNCTION "sincroniza_area_legado"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  mapeado "PapelFuncional";
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW."papel_responsavel" IS DISTINCT FROM OLD."papel_responsavel"
     AND NEW."area_id" IS NOT DISTINCT FROM OLD."area_id" THEN
    -- Só o enum mudou: é o código antigo escrevendo. A área segue o enum.
    NEW."area_id" := (
      SELECT a."id" FROM "areas" a
      WHERE a."nome" = CASE NEW."papel_responsavel"::text
        WHEN 'CLIENTE' THEN 'Cliente' WHEN 'TECNICO' THEN 'Técnico'
        WHEN 'QUALIDADE' THEN 'Qualidade' WHEN 'AUDITOR' THEN 'Auditor'
        WHEN 'DIRETORIA' THEN 'Diretoria' END
    );
  ELSIF NEW."area_id" IS NOT NULL THEN
    -- Código novo: o enum segue a área.
    mapeado := (
      SELECT (CASE a."nome"
        WHEN 'Cliente' THEN 'CLIENTE' WHEN 'Técnico' THEN 'TECNICO'
        WHEN 'Qualidade' THEN 'QUALIDADE' WHEN 'Auditor' THEN 'AUDITOR'
        WHEN 'Diretoria' THEN 'DIRETORIA' END)::"PapelFuncional"
      FROM "areas" a WHERE a."id" = NEW."area_id"
    );
    -- Área original renomeada perde o nome do mapa; sem troca de área, uma
    -- escrita qualquer (marcar o item) não apaga o enum que já estava certo.
    IF NOT (mapeado IS NULL AND TG_OP = 'UPDATE'
            AND NEW."area_id" IS NOT DISTINCT FROM OLD."area_id") THEN
      NEW."papel_responsavel" := mapeado;
    END IF;
  ELSIF TG_OP = 'INSERT' AND NEW."papel_responsavel" IS NOT NULL THEN
    -- Inserção do código antigo, só com o enum.
    NEW."area_id" := (
      SELECT a."id" FROM "areas" a
      WHERE a."nome" = CASE NEW."papel_responsavel"::text
        WHEN 'CLIENTE' THEN 'Cliente' WHEN 'TECNICO' THEN 'Técnico'
        WHEN 'QUALIDADE' THEN 'Qualidade' WHEN 'AUDITOR' THEN 'Auditor'
        WHEN 'DIRETORIA' THEN 'Diretoria' END
    );
  ELSE
    -- Sem área: o enum também fica vazio.
    NEW."papel_responsavel" := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "modelos_etapa_sincroniza_area"
  BEFORE INSERT OR UPDATE ON "modelos_etapa"
  FOR EACH ROW EXECUTE FUNCTION "sincroniza_area_legado"();

CREATE TRIGGER "modelos_micro_etapa_sincroniza_area"
  BEFORE INSERT OR UPDATE ON "modelos_micro_etapa"
  FOR EACH ROW EXECUTE FUNCTION "sincroniza_area_legado"();

CREATE TRIGGER "micro_etapas_certificacao_sincroniza_area"
  BEFORE INSERT OR UPDATE ON "micro_etapas_certificacao"
  FOR EACH ROW EXECUTE FUNCTION "sincroniza_area_legado"();

-- Linhas gravadas pelo código novo antes desta migration ficaram com o enum
-- nulo: tocá-las dispara o trigger e preenche.
UPDATE "modelos_etapa" SET "area_id" = "area_id"
  WHERE "area_id" IS NOT NULL AND "papel_responsavel" IS NULL;
UPDATE "modelos_micro_etapa" SET "area_id" = "area_id"
  WHERE "area_id" IS NOT NULL AND "papel_responsavel" IS NULL;
UPDATE "micro_etapas_certificacao" SET "area_id" = "area_id"
  WHERE "area_id" IS NOT NULL AND "papel_responsavel" IS NULL;
