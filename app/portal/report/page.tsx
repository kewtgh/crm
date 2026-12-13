import type {Metadata} from "next";
import {FamilyReport} from "@/components/family-report";
export const metadata:Metadata={title:"Student report · 学生报告",robots:{index:false,follow:false,nocache:true},referrer:"no-referrer"};
export default function Page(){return <FamilyReport/>;}
