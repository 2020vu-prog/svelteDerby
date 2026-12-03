##NOTE:
* Backend Lambda runtimes are currently mixed: `derbyMain` and `dynamoMain` use Node 16, while `sqsCcaMain` uses Node 22.
* Node 22 is recommended for local backend development. See each module's documentation for its deployed runtime.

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
