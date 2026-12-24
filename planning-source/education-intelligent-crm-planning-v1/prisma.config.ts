import { definePrismaConfig } from "prisma/config";
import { defineConfig, postgres18, postgresDriver, prisma7Schema } from "@prisma/orm-postgres/config";

// Offline by default. Never inherit the CRM application's DATABASE_URL.
const connection = process.env.PLANNING_TEST_DATABASE_URL;
if (connection && !/^postgresql:\/\/postgres:[a-f0-9]{64}@127\.0\.0\.1:\d+\/test_planning_[a-f0-9]{16}$/.test(connection)) {
  throw new Error("Expected the disposable planning test database");
}

export default definePrismaConfig({
  orm: defineConfig({
    contract: prisma7Schema("prisma/schema.prisma", {
      requiredCapabilities: [...postgres18, ...postgresDriver],
    }),
    output: "src/prisma",
    db: { connection },
  }),
});
