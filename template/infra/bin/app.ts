#!/usr/bin/env node
import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import type { Construct } from "constructs";
import { AppStack, createSimpleApp, type AppStackProps } from "simplestack/cdk";

/** Add the app's tables here with this.addTable("ENV_VAR", table). */
class SimpleAppStack extends AppStack {
	constructor(scope: Construct, id: string, props: AppStackProps) {
		super(scope, id, props);

		const users = new dynamodb.TableV2(this, "Users", {
			partitionKey: {
				name: "email",
				type: dynamodb.AttributeType.STRING,
			},
			billing: dynamodb.Billing.onDemand(),
			pointInTimeRecoverySpecification: {
				pointInTimeRecoveryEnabled: true,
			},
			removalPolicy: cdk.RemovalPolicy.RETAIN,
		});
		this.addTable("USERS_TABLE", users);
	}
}

createSimpleApp({
	rootDir: path.join(__dirname, "..", ".."),
	createAppStack: (scope, id, props) => new SimpleAppStack(scope, id, props),
	// Options beyond env/prod.env, e.g.:
	// appProps: () => ({
	// 	publicApiPrefixes: ["/api/public/"],
	// 	api: { durable: true, memorySize: 512 },
	// 	site: { frameSources: ["https://www.youtube-nocookie.com"] },
	// }),
});
