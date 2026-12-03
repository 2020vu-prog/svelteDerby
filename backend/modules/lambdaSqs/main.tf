
variable "DeployEnvironment" {}
variable "DistDbArn" {}
variable "DynamoDbArn" {}
variable "S3DistBucket" {}
variable "S3DistBucketArn" {}
variable "AwsRegion" {}
variable "CcaQueueArn" {}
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
  accountId   = data.aws_caller_identity.current.account_id
  IotArn      = "arn:aws:iot:${var.AwsRegion}:${local.accountId}"

  zipFile = "${path.module}/src/package.zip"

}


data "aws_caller_identity" "current" {}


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
        "lambda.amazonaws.com"
      ]
      type = "Service"
    }

    actions = ["sts:AssumeRole"]
  }
}



resource "aws_iam_role" "iam_for_lambda_cca" {
  name_prefix          = "iam_for_lambda_cca_"
  permissions_boundary = var.ManagedRolePermissionsBoundaryArn
  assume_role_policy   = data.aws_iam_policy_document.policy.json
  tags                 = local.tags
}

resource "aws_cloudwatch_log_group" "sqsCcaLogRetention" {
  name              = "/aws/lambda/sqsCcaMain"
  retention_in_days = 90
}

resource "aws_lambda_function" "lambda" {
  function_name = "sqsCcaMain"

  filename         = local.zipFile
  source_code_hash = filebase64sha256(local.zipFile)

  role        = aws_iam_role.iam_for_lambda_cca.arn
  handler     = "ccaMain.handler"
  runtime     = "nodejs22.x"
  memory_size = 1024
  publish     = true
  tags        = local.tags
  # The final archive reads a whole event and may wait about half a minute for
  # records still in flight. Keep below the queue's visibility timeout.
  timeout = 120
  environment {
    variables = {
      DistDbTable   = local.DistDbTable
      DistDbArn     = var.DistDbArn
      DynamoDbTable = local.DynamoDbTable
      DynamoDbArn   = var.DynamoDbArn
      AwsRegion     = var.AwsRegion
      DstBucket     = var.S3DistBucket
      DstBucketArn  = var.S3DistBucketArn
      CcaQueueArn   = var.CcaQueueArn
    }
  }

}

/*
*** Begin permissions mods 
*/
data "aws_iam_policy_document" "sqs_allow_doc" {
  statement {
    actions = [
      "iot:Connect",
      "iot:Publish",
    ]
    resources = [
      "*"
    ]
  }

  statement {
    actions = [
      "logs:CreateLogGroup",
      "logs:CreateLogStream",
      "logs:PutLogEvents",

      "sqs:ReceiveMessage",
      "sqs:DeleteMessage",
      "sqs:GetQueueAttributes",

      "dynamodb:GetRecords",
      "dynamodb:GetShardIterator",
      "dynamodb:Query",
      "dynamodb:BatchWriteItem",
      "dynamodb:BatchGetItem",
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "s3:GetObject",
      "s3:PutObject",
      "s3:PutObjectAcl"
    ]
    resources = [
      "arn:aws:logs:*:*:*",
      var.CcaQueueArn,
      var.DistDbArn,
      var.DynamoDbArn,
      "${var.S3DistBucketArn}",
      "${var.S3DistBucketArn}/*"
    ]
  }
}
resource "aws_iam_policy" "ccaMain_allow" {
  name_prefix = "ccaMain_allow_"
  path        = "/"
  policy      = data.aws_iam_policy_document.sqs_allow_doc.json
}
resource "aws_iam_role_policy_attachment" "eventwatch_dynamo_policy_attach" {
  role       = aws_iam_role.iam_for_lambda_cca.name
  policy_arn = aws_iam_policy.ccaMain_allow.arn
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
