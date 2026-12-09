
variable "DeployEnvironment" {}
variable "DistDbArn" {}
variable "DynamoDbArn" {}
variable "DynamoDbStreamArn" {}
variable "S3DistBucket" {}
variable "S3DistBucketArn" {}
variable "AwsRegion" {}
variable "ManagedRolePermissionsBoundaryArn" {}

locals {
  tags = {
    Environment = var.DeployEnvironment
    CreatedBy   = "terraform ${basename(path.cwd)}"
  }
  ddbList       = split("/", var.DynamoDbArn)
  DynamoDbTable = element(local.ddbList, length(local.ddbList) - 1)

  distDdbList = split("/", var.DistDbArn)
  DistDbTable = element(local.distDdbList, length(local.distDdbList) - 1)

  zipFile = "${path.module}/src/package.zip"

}


resource "null_resource" "install_npm_deps" {
  provisioner "local-exec" {
    command     = "npm install"
    working_dir = "${path.module}/src/"
  }
}

data "aws_iam_policy_document" "policy" {
  statement {
    sid    = ""
    effect = "Allow"

    principals {
      identifiers = [
        "lambda.amazonaws.com",
        "edgelambda.amazonaws.com",
      ]
      type = "Service"
    }

    actions = ["sts:AssumeRole"]
  }
}



resource "aws_iam_role" "iam_for_lambda_dynamo" {
  name_prefix          = "iam_for_lambda_dynamo_"
  permissions_boundary = var.ManagedRolePermissionsBoundaryArn
  assume_role_policy   = data.aws_iam_policy_document.policy.json
  tags                 = local.tags
}

resource "aws_cloudwatch_log_group" "dynamoMainLogRetention" {
  name              = "/aws/lambda/dynamoMain"
  retention_in_days = 90
}
resource "aws_lambda_function" "lambda" {
  function_name = "dynamoMain"

  filename         = local.zipFile
  source_code_hash = filebase64sha256(local.zipFile)

  role        = aws_iam_role.iam_for_lambda_dynamo.arn
  handler     = "dynamoMain.handler"
  runtime     = "nodejs24.x"
  memory_size = 1024
  publish     = true
  tags        = local.tags

  # Room for the writer's bounded storage retries. Not capped: sequence
  # allocation is made safe by a conditional put, not by serialization.
  timeout = 60
  environment {
    variables = {
      DistDbTable   = local.DistDbTable
      DistDbArn     = var.DistDbArn
      DynamoDbTable = local.DynamoDbTable
      DynamoDbArn   = var.DynamoDbArn
      AwsRegion     = var.AwsRegion
      DstBucket     = var.S3DistBucket
      DstBucketArn  = var.S3DistBucketArn
      # Namespace of the DistributionWriteDropped embedded metric.
      MetricNamespace = "SvelteDerby/${var.DeployEnvironment}"
    }
  }

}

/*
*** Begin permissions mods 
*/
data "aws_iam_policy_document" "dynamo_allow_doc" {
  statement {
    actions = [
      "logs:CreateLogGroup",
      "logs:CreateLogStream",
      "logs:PutLogEvents",


      "dynamodb:ListStreams",
      "dynamodb:GetRecords",
      "dynamodb:GetShardIterator",
      "dynamodb:DescribeStream",
      "dynamodb:Query",
      "dynamodb:BatchWriteItem",
      "dynamodb:BatchGetItem",
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "s3:PutObject",
      "s3:PutObjectAcl"
    ]
    resources = [
      "arn:aws:logs:*:*:*",
      var.DistDbArn,
      var.DynamoDbArn,
      var.DynamoDbStreamArn,
      "${var.S3DistBucketArn}/*"
    ]
  }
}
resource "aws_iam_policy" "dynamo_allow" {
  name_prefix = "dynamo_allow_"
  path        = "/"
  policy      = data.aws_iam_policy_document.dynamo_allow_doc.json
}
resource "aws_iam_role_policy_attachment" "eventwatch_dynamo_policy_attach" {
  role       = aws_iam_role.iam_for_lambda_dynamo.name
  policy_arn = aws_iam_policy.dynamo_allow.arn
}
output "ddbTable" {
  value = local.DynamoDbTable
}

output "qualified_arn" {
  value = aws_lambda_function.lambda.qualified_arn
}
output "arn" {
  value = aws_lambda_function.lambda.arn
}
output "invoke_arn" {
  value = aws_lambda_function.lambda.invoke_arn
}
output "function_name" {
  value = aws_lambda_function.lambda.function_name
}
output "version" {
  value = aws_lambda_function.lambda.version
}
