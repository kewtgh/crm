import {z} from "zod";
export const maxContractEnrollmentBatch=20;
const linkBatchItems=z.array(z.object({id:z.uuid(),enrollmentId:z.uuid()}).strict()).min(1).max(maxContractEnrollmentBatch)
 .refine(items=>new Set(items.map(item=>item.enrollmentId.toLowerCase())).size===items.length
  &&new Set(items.map(item=>item.id.toLowerCase())).size===items.length);
export const contractEnrollmentMutationSchema=z.discriminatedUnion("operation",[
  z.object({operation:z.literal("link"),id:z.uuid(),enrollmentId:z.uuid(),requestKey:z.string().min(8).max(160)}).strict(),
  z.object({operation:z.literal("link-batch"),items:linkBatchItems,requestKey:z.string().trim().min(8).max(160)}).strict(),
  z.object({operation:z.literal("unlink"),id:z.uuid(),expectedRevision:z.number().int().positive(),reason:z.string().trim().min(1).max(1000),requestKey:z.string().min(8).max(160)}).strict(),
]);
export type ContractEnrollmentMutation= z.infer<typeof contractEnrollmentMutationSchema>;
