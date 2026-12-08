##NOTE:
* The Terraform-managed Lambdas (`lambdaDerby`, `lambdaDistPublisher`, `lambdaDynamo`, `lambdaSqs`) run on Node 24 (`nodejs24.x`).
* Node 24 is required for local backend development; `backend/test` enforces Node 24 and npm 11.

# Stand up AWS infrastructure
* copy awsVarTemplate.sh to a private file (probably outside of the git tree)
* update the varTemplate with credentials for the AWS account and environment you will use
* source in the template
* run: terraform init
* run: terraform apply
# Table Structure notes
DynamoDB: Derby
		Drivers
		RaceStandings
		RacePhases

DynamoDB: Distribution
	KEYED by TIMESTAMP!!


getRaceHistory:   25 most recent records from Distribution
		(no longer consolidated; SQS carries only final-archive requests)

terraform: migrate from locall state to aws backend:
	terraform init --migrate-state -backend-config=$TF_BACKEND_CONFIG
