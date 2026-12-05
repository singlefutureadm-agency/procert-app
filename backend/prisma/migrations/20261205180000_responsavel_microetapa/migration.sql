-- AlterTable
ALTER TABLE "micro_etapas_certificacao" ADD COLUMN     "responsavel_id" INTEGER;

-- AlterTable
ALTER TABLE "modelos_micro_etapa" ADD COLUMN     "responsavel_id" INTEGER;

-- AddForeignKey
ALTER TABLE "modelos_micro_etapa" ADD CONSTRAINT "modelos_micro_etapa_responsavel_id_fkey" FOREIGN KEY ("responsavel_id") REFERENCES "funcionarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "micro_etapas_certificacao" ADD CONSTRAINT "micro_etapas_certificacao_responsavel_id_fkey" FOREIGN KEY ("responsavel_id") REFERENCES "funcionarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

