#!/usr/bin/env node
import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import type { Construct } from "constructs";
import { AppStack, createSimpleApp, type AppStackProps } from "simplestack/cdk";

/**
 * SimpleStack's App stack (Go API, site, CloudFront, edge auth) plus this
 * app's data. Add tables with this.addTable("ENV_VAR", table): the API gets
 * the table name in that variable and read/write access.
 */
class SimpleAppStack extends AppStack {
	constructor(scope: Construct, id: string, props: AppStackProps) {
		super(scope, id, props);

		// Users, keyed by email (github.com/XyoDev/SimpleStack/go/accounts).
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

// Stacks <APP_NAME>-Base and <APP_NAME>-App, from env/prod.env.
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
